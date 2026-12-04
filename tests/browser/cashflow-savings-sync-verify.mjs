/**
 * cashflow-savings-sync-verify.mjs — SINKRONISASI HAPUS TABUNGAN (investasi) ANTAR PERANGKAT.
 *
 * Kasus nyata: tabungan yang dibuat di HP muncul di laptop (dan sebaliknya), TETAPI menghapus
 * tabungan di satu perangkat tidak menghilangkannya di perangkat lain.
 *
 * Server tiruan meniru backend apa adanya:
 *   - `listInvestments` hanya mengembalikan baris `active` KECUALI diminta `includeVoided`
 *     (Investments.gs: `.filter(row => !options || options.includeVoided || row[12] === 'active')`),
 *   - `createInvestment` idempoten berdasarkan clientRef,
 *   - `voidInvestment` menandai `voided` (dan menolak id yang tidak dikenal).
 *
 * Skenario:
 *   S1) pembuatan tabungan tetap bekerja & terlihat di perangkat lain
 *   S2) hapus di perangkat A -> hilang di perangkat B (dan tidak muncul kembali)
 *   S3) hapus di perangkat B -> hilang di perangkat A
 *   S4) tabungan dibuat OFFLINE lalu dihapus -> tidak pernah terkirim & tidak muncul di perangkat lain
 *   S5) tabungan lain TIDAK ikut terhapus; tarik ulang tidak memunculkan kembali yang terhapus
 *
 * Prasyarat: server statis lokal jalan di http://127.0.0.1:3000.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT_DASAR = Number(process.env.CF_CDP_PORT || 9741);
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => {
  results.push({ n, ok: Boolean(ok), d: String(d || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` - ${d}`}`);
};

const MOCK = (rowsJson, opsi = '{}') => `
  window.__srv = { rows: ${rowsJson}, online: true, posts: [], opts: ${opsi} };
  window.__kategori = [
    { categoryId: 'investment-general', categoryType: 'investment', name: 'Investasi', displayName: 'Investasi', isActive: true },
    { categoryId: 'expense-food', categoryType: 'expense', name: 'Makanan & Minuman', displayName: 'Makanan & minuman', isActive: true },
    { categoryId: 'income-salary', categoryType: 'income', name: 'Gaji', displayName: 'Gaji', isActive: true }
  ];
  const real = window.CashflowApi;
  const rows = window.__srv.rows;
  const kategori = window.__kategori;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  const aktifSaja = (daftar, sertakanVoided) => daftar.filter(function (r) { return sertakanVoided || r.status !== 'voided'; });
  Object.assign(stub, real, {
    enabled: function () { return true; },
    getToken: function () { return 'uji'; },
    setToken: function () {},
    isAuthenticated: function () { return true; },
    get: async function (action, params) {
      params = params || {};
      if (!window.__srv.online) throw new Error('Tidak dapat menghubungi server. Periksa koneksi internet Anda.');
      const sertakanVoided = String(params.includeVoided || '') === 'true' || params.includeVoided === true;
      if (action === 'listCategories') {
        const tipe = params.categoryType ? String(params.categoryType) : '';
        return { items: kategori.filter(function (k) { return !tipe || k.categoryType === tipe; }) };
      }
      if (action === 'listInvestments') return { items: aktifSaja(rows, sertakanVoided) };
      if (action === 'listTransactions' || action === 'list') return { items: [] };
      return { items: [] };
    },
    post: async function (action, payload) {
      payload = payload || {};
      window.__srv.posts.push({ action: action, nama: payload.name || '' });
      if (!window.__srv.online) throw new Error('Tidak dapat menghubungi server. Periksa koneksi internet Anda.');
      if (action === 'listInvestments' || action === 'listTransactions' || action === 'listCategories') return this.get(action, payload);

      if (action === 'createInvestment') {
        const ref = payload.clientRef || '';
        if (ref) { const ada = rows.find(function (r) { return r.clientRef === ref; }); if (ada) return ada; }
        const row = {
          investmentId: 'f1e2d3c4-0000-4000-8000-00000000000' + (rows.length + 1), clientRef: ref, ownerId: 'uji', name: payload.name,
          code: payload.code, categoryId: payload.categoryId || 'investment-general',
          buyPriceMinor: payload.buyPriceMinor, currentPriceMinor: payload.currentPriceMinor,
          units: 1, unitName: 'rupiah', unitMultiplier: 1, dateBought: payload.dateBought,
          notes: payload.notes || '', status: 'active', version: 1
        };
        rows.push(row);
        return row;
      }
      if (action === 'voidInvestment') {
        const f = rows.find(function (r) { return r.investmentId === payload.investmentId; });
        if (!f) { const e = new Error('Investment not found.'); e.permanent = true; throw e; }
        f.status = 'voided';
        f.version = (f.version || 1) + 1;
        return f;
      }
      if (action === 'updateInvestment') {
        const f = rows.find(function (r) { return r.investmentId === payload.investmentId; });
        if (f) { f.version = (f.version || 1) + 1; return f; }
        const e = new Error('Investment not found.'); e.permanent = true; throw e;
      }
      return { ok: true };
    }
  });
  window.CashflowApi = stub;
`;

const BERSIHKAN = `
  const store = window.financeStore;
  store.saveTransactions([]); store.saveInvestments([]); store.saveSyncQueue([]);
  localStorage.removeItem('cf.voided.v1'); localStorage.removeItem('cf.syncRetired.v1');
  localStorage.removeItem('finflow_investment_deleted_v1');
`;

/** Isi form Rp Nabung + submit (jalur UI asli). Tanpa `return` agar bisa dirangkai. */
const NABUNG = (kategori, nominal, catatan = '') => `
  window.app.openInvestModal();
  document.getElementById('invest-input-category').value = '${kategori}';
  document.getElementById('invest-input-buyprice').value = '${nominal}';
  if (document.getElementById('invest-input-notes')) document.getElementById('invest-input-notes').value = '${catatan}';
  document.getElementById('invest-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(function (r) { setTimeout(r, 1500); });
`;

const TARIK = `
  await window.app.syncFromSpreadsheet();
  await new Promise(function (r) { setTimeout(r, 800); });
  return true;
`;

const LIHAT = `
  const store = window.financeStore;
  return {
    lokal: store.getInvestments().map(function (i) { return { id: i.id, nama: i.name, pending: i.pending === true }; }),
    server: window.__srv.rows.map(function (r) { return { id: r.investmentId, nama: r.name, status: r.status }; }),
    antrean: store.getSyncQueue().map(function (q) { return q.kind + ':' + q.op; }),
    tertunda: (function () { try { return JSON.parse(localStorage.getItem('cf.syncRetired.v1') || '[]').length; } catch (e) { return -1; } })(),
    error: window.app.lastSyncError || ''
  };
`;

let portBerikut = PORT_DASAR;
const bukaSesi = async () => {
  const port = portBerikut++;
  const profile = mkdtempSync(join(tmpdir(), 'cf-sav-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  let page = null;
  for (let i = 0; i < 60 && !page; i += 1) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum siap */ }
    if (!page) await sleep(250);
  }
  if (!page) throw new Error('Chrome DevTools tidak tersedia');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 1; const pend = new Map(); const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => { });
    if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140));
  });
  var send = (method, params = {}) => {
    const rid = id++;
    ws.send(JSON.stringify({ id: rid, method, params }));
    return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 30000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); });
  };
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal');
    return r.result.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(2700);
  await evaluate(`window.alert = function () {}; window.confirm = function () { return true; }; return true;`).catch(() => { });
  return { evaluate, errors, tutup: async () => { try { ws.close(); } catch { /* sudah */ } try { chrome.kill(); } catch { /* mati */ } await sleep(250); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } } };
};

const sesi = [];
const buka = async () => { const s = await bukaSesi(); sesi.push(s); return s; };

try {
  /* ---------------- S1: pembuatan tabungan tetap bekerja ---------------- */
  console.log('--- S1: buat tabungan di perangkat A, lihat di perangkat B ---');
  const A = await buka();
  await A.evaluate(MOCK('[]') + BERSIHKAN);
  const buat = await A.evaluate(NABUNG('Dana Darurat', '1500000', 'Uji Sinkron') + LIHAT);
  check('S1a) tabungan tersimpan lokal & terkirim ke server',
    buat.lokal.length === 1 && buat.server.length === 1 && buat.server[0].status === 'active' && buat.antrean.length === 0,
    JSON.stringify(buat));

  const serverAwal = await A.evaluate(`return JSON.stringify(window.__srv.rows);`);
  const B = await buka();
  await B.evaluate(MOCK(serverAwal) + BERSIHKAN + TARIK);
  const lihatB = await B.evaluate(LIHAT);
  check('S1b) perangkat B melihat tabungan yang sama',
    lihatB.lokal.length === 1 && lihatB.server.length === 1,
    JSON.stringify({ lokalB: lihatB.lokal, server: lihatB.server }));

  /* ---------------- S2: hapus di A -> hilang di B ---------------- */
  console.log('--- S2: hapus tabungan di perangkat A ---');
  const hapusA = await A.evaluate(`
    const id = window.financeStore.getInvestments()[0].id;
    await window.app.deleteInvestment(id);
    await new Promise(function (r) { setTimeout(r, 1200); });
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 700); });
    ${LIHAT}
  `);
  check('S2a) hapus di A: hilang lokal di A & ditandai VOIDED di server',
    hapusA.lokal.length === 0 && hapusA.server.length === 1 && hapusA.server[0].status === 'voided',
    JSON.stringify({ lokal: hapusA.lokal, server: hapusA.server, error: hapusA.error }));

  const serverSetelahHapus = await A.evaluate(`return JSON.stringify(window.__srv.rows);`);
  const bSetelah = await B.evaluate(MOCK(serverSetelahHapus) + TARIK);
  void bSetelah;
  const lihatB2 = await B.evaluate(LIHAT);
  check('S2b) perangkat B TIDAK lagi menampilkan tabungan yang dihapus (inti bug yang dilaporkan)',
    lihatB2.lokal.length === 0,
    JSON.stringify({ lokalB: lihatB2.lokal, server: lihatB2.server, error: lihatB2.error }));

  await B.evaluate(TARIK);
  const lihatB3 = await B.evaluate(LIHAT);
  check('S2c) tarik ulang (refresh) di B tidak memunculkan kembali tabungan terhapus',
    lihatB3.lokal.length === 0, JSON.stringify({ lokalB: lihatB3.lokal }));

  await A.evaluate(TARIK);
  const lihatA2 = await A.evaluate(LIHAT);
  check('S2d) tarik ulang di A juga tidak memunculkan kembali', lihatA2.lokal.length === 0, JSON.stringify({ lokalA: lihatA2.lokal }));

  /* ---------------- S3: hapus di B -> hilang di A ---------------- */
  console.log('--- S3: arah sebaliknya (buat di B, hapus di B, cek di A) ---');
  const buatB = await B.evaluate(NABUNG('Emas', '2500000', 'Dari B') + LIHAT);
  check('S3a) tabungan dibuat di B & terkirim ke server', buatB.server.filter((r) => r.status === 'active').length === 1,
    JSON.stringify({ server: buatB.server, error: buatB.error }));
  const serverB = await B.evaluate(`return JSON.stringify(window.__srv.rows);`);
  await A.evaluate(MOCK(serverB) + TARIK);
  const aLihatB = await A.evaluate(LIHAT);
  check('S3b) perangkat A menerima tabungan dari B', aLihatB.lokal.length === 1, JSON.stringify({ lokalA: aLihatB.lokal }));

  const hapusB = await B.evaluate(`
    const id = window.financeStore.getInvestments().find(function (i) { return i.name.indexOf('Emas') >= 0 || i.category === 'Emas'; }).id;
    await window.app.deleteInvestment(id);
    await new Promise(function (r) { setTimeout(r, 1200); });
    ${LIHAT}
  `);
  check('S3c) hapus di B: baris server menjadi voided', hapusB.server.every((r) => r.status === 'voided'),
    JSON.stringify({ server: hapusB.server, error: hapusB.error }));
  const serverB2 = await B.evaluate(`return JSON.stringify(window.__srv.rows);`);
  await A.evaluate(MOCK(serverB2) + TARIK);
  const aLihatB2 = await A.evaluate(LIHAT);
  check('S3d) perangkat A tidak lagi menampilkan tabungan yang dihapus di B', aLihatB2.lokal.length === 0,
    JSON.stringify({ lokalA: aLihatB2.lokal }));

  /* ---------------- S4: dibuat OFFLINE lalu dihapus ---------------- */
  console.log('--- S4: tabungan dibuat offline lalu dihapus (belum pernah terkirim) ---');
  const C = await buka();
  await C.evaluate(MOCK('[]') + BERSIHKAN);
  const offline = await C.evaluate(`
    window.__srv.online = false;
    ${NABUNG('Saham', '500000', 'Offline')}
    const store = window.financeStore;
    const setelahBuat = { lokal: store.getInvestments().length, antrean: store.getSyncQueue().length };
    const id = store.getInvestments()[0].id;
    await window.app.deleteInvestment(id);
    await new Promise(function (r) { setTimeout(r, 800); });
    window.__srv.online = true;
    await window.app.processSyncQueue();
    await new Promise(function (r) { setTimeout(r, 900); });
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 600); });
    return {
      setelahBuat: setelahBuat,
      lokal: store.getInvestments().length,
      antrean: store.getSyncQueue().length,
      server: window.__srv.rows.length,
      error: window.app.lastSyncError || ''
    };
  `);
  check('S4a) dibuat offline: tersimpan lokal + masuk antrean', offline.setelahBuat.lokal === 1 && offline.setelahBuat.antrean === 1,
    JSON.stringify(offline.setelahBuat));
  check('S4b) setelah dihapus: antrean bersih, server TIDAK pernah menerima aset itu',
    offline.lokal === 0 && offline.antrean === 0 && offline.server === 0,
    JSON.stringify(offline));

  /* ---------------- S5: tabungan lain tidak ikut terhapus ---------------- */
  console.log('--- S5: hapus satu, tabungan lain aman + tidak muncul kembali ---');
  const D = await buka();
  await D.evaluate(MOCK('[]') + BERSIHKAN);
  await D.evaluate(NABUNG('Dana Darurat', '1000000', 'Satu'));
  await D.evaluate(NABUNG('Reksadana', '2000000', 'Dua') + LIHAT);
  const dua = await D.evaluate(LIHAT);
  check('S5a) dua tabungan tersimpan', dua.lokal.length === 2 && dua.server.filter((r) => r.status === 'active').length === 2,
    JSON.stringify({ lokal: dua.lokal.length, server: dua.server }));

  const hapusSatu = await D.evaluate(`
    const target = window.financeStore.getInvestments().find(function (i) { return i.name.indexOf('Dua') >= 0; });
    await window.app.deleteInvestment(target.id);
    await new Promise(function (r) { setTimeout(r, 1200); });
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 700); });
    ${LIHAT}
  `);
  check('S5b) hanya tabungan yang dipilih yang terhapus (yang lain utuh)',
    hapusSatu.lokal.length === 1 && hapusSatu.lokal[0].nama.indexOf('Satu') >= 0 &&
    hapusSatu.server.filter((r) => r.status === 'active').length === 1 && hapusSatu.server.filter((r) => r.status === 'voided').length === 1,
    JSON.stringify({ lokal: hapusSatu.lokal, server: hapusSatu.server }));

  const serverS5 = await D.evaluate(`return JSON.stringify(window.__srv.rows);`);
  const E = await buka();
  await E.evaluate(MOCK(serverS5) + BERSIHKAN + TARIK + TARIK);
  const lihatE = await E.evaluate(LIHAT);
  check('S5c) perangkat lain hanya melihat tabungan yang tersisa (tanpa duplikat)',
    lihatE.lokal.length === 1 && lihatE.lokal[0].nama.indexOf('Satu') >= 0,
    JSON.stringify({ lokalE: lihatE.lokal }));

  check('tanpa exception JavaScript di semua sesi',
    sesi.every((s) => s.errors.length === 0),
    JSON.stringify(sesi.map((s) => s.errors.slice(0, 1)).filter((e) => e.length)));
} catch (error) {
  check('verifikasi sinkronisasi tabungan berjalan', false, error.message);
} finally {
  for (const s of sesi) await s.tutup();
}

const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI SINKRONISASI TABUNGAN: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
