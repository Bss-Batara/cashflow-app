/**
 * cashflow-create-identity-verify.mjs — IDENTITAS SETELAH CREATE DIKUKUHI SERVER.
 *
 * Menguji tiga lubang nyata yang muncul pada jendela antara "create diakui server" dan
 * "tarikan data berikutnya":
 *   S1) create sukses, tarikan setelahnya GAGAL (jaringan) -> baris lokal masih 'tx-…'
 *       S1b) baris lokal HARUS memakai identitas server (transactionId), bukan 'tx-…'
 *       S1c) hapus pada baris itu HARUS ter-void di server (bukan hanya lokal)
 *       S1d) tarikan berikutnya TIDAK boleh memunculkan kembali baris terhapus
 *   S2) edit pada jendela yang sama HARUS sampai ke server (tidak hilang diam-diam)
 *   S3) hapus saat pengiriman create MASIH BERJALAN -> server sudah punya barisnya,
 *       jadi hapus WAJIB dipastikan ter-void di server
 *
 * Semua server tiruan (mock GAS) ada di dalam halaman; TIDAK menyentuh data produksi.
 * Prasyarat: server statis lokal jalan di http://127.0.0.1:3000.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.CF_CDP_PORT || 9713);
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => {
  results.push({ n, ok: Boolean(ok), d: String(d || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`);
};

const MOCK = (rowsJson, opts = '{}') => `
  window.__srv = { rows: ${rowsJson}, online: true, delayMs: 0, failPullAfterCreate: false, pullFailed: false, createdOnce: false, posts: [], opts: ${opts} };
  window.__srv.delayMs = Number(window.__srv.opts.delayMs || 0);
  window.__srv.failPullAfterCreate = window.__srv.opts.failPullAfterCreate === true;
  const jeda = (ms) => new Promise((r) => setTimeout(r, ms));
  const real = window.CashflowApi;
  const rows = window.__srv.rows;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  const kategori = [
    { categoryId: 'cat-gaji', displayName: 'Gaji', name: 'Gaji', type: 'income' },
    { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', name: 'Konsumsi', type: 'expense' }
  ];
  Object.assign(stub, real, {
    enabled: function () { return true; },
    getToken: function () { return 'uji'; },
    setToken: function () {},
    isAuthenticated: function () { return true; },
    get: async function (action, params) {
      if (action === 'listCategories') return { items: kategori };
      if (action === 'listInvestments') return { items: [] };
      if (action === 'listTransactions' || action === 'list') {
        if (!window.__srv.online) throw new Error('jaringan terputus');
        if (window.__srv.failPullAfterCreate && window.__srv.createdOnce && !window.__srv.pullFailed) {
          window.__srv.pullFailed = true;
          throw new Error('jaringan terputus saat tarik data');
        }
        const sertakanVoided = String((params && params.includeVoided) || '') === 'true' || (params && params.includeVoided) === true;
        return { items: rows.filter(function (r) { return sertakanVoided || r.status !== 'voided'; }) };
      }
      if (action === 'listInvestments') return { items: [] };
      return { items: [] };
    },
    post: async function (action, payload) {
      payload = payload || {};
      window.__srv.posts.push(action);
      if (action === 'listTransactions' || action === 'listInvestments' || action === 'listCategories') {
        return this.get(action, payload);
      }
      if (window.__srv.delayMs) await jeda(window.__srv.delayMs);
      if (!window.__srv.online) throw new Error('jaringan terputus');
      if (action === 'createTransaction') {
        const ref = payload.clientRef || '';
        if (ref) { const f = rows.find(function (r) { return r.clientRef === ref; }); if (f) return f; }
        const row = { transactionId: 'srv-' + (rows.length + 1), clientRef: ref, type: payload.type, title: payload.title, amountMinor: payload.amountMinor, categoryId: payload.categoryId, transactionDate: payload.transactionDate, wallet: payload.wallet, note: payload.note, status: 'active', version: 1 };
        rows.push(row); window.__srv.createdOnce = true; return row;
      }
      if (action === 'voidTransaction') {
        const f = rows.find(function (r) { return r.transactionId === payload.transactionId; });
        if (f) { f.status = 'voided'; f.version = (f.version || 1) + 1; return { transactionId: f.transactionId, status: 'voided' }; }
        const e = new Error('Transaction not found'); e.permanent = true; throw e;
      }
      if (action === 'updateTransaction') {
        const f = rows.find(function (r) { return r.transactionId === payload.transactionId; });
        if (f) {
          if (payload.title) f.title = payload.title;
          if (payload.amountMinor) f.amountMinor = payload.amountMinor;
          f.version = (f.version || 1) + 1;
          return f;
        }
        return { ok: true };
      }
      return { ok: true };
    }
  });
  window.CashflowApi = stub;
  return true;
`;

const bukaSesi = async (port) => {
  const profile = mkdtempSync(join(tmpdir(), 'cf-idn-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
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
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(2600);
  await evaluate(`window.alert = function () {}; window.confirm = function () { return true; }; return true;`).catch(() => { });
  return { evaluate, errors, tutup: async () => { try { chrome.kill(); } catch { /* mati */ } await sleep(200); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } } };
};

const PERSIAPAN = (mock) => mock + `
  const store = window.financeStore;
  store.saveTransactions([]);
  store.saveInvestments([]);
  store.saveSyncQueue([]);
  localStorage.removeItem('cf.voided.v1');
  localStorage.removeItem('cf.syncRetired.v1');
  return true;
`;

const KIRIM = (judul, nominal) => `
  window.app.openTxModal('income');
  document.getElementById('tx-input-amount').value = '${nominal}';
  document.getElementById('tx-input-title').value = '${judul}';
  const cat = document.getElementById('tx-input-category');
  if (cat) {
    if (!Array.from(cat.options).some(function (o) { return o.value === 'Gaji'; })) {
      const o = document.createElement('option'); o.value = 'Gaji'; o.textContent = 'Gaji'; cat.appendChild(o);
    }
    cat.value = 'Gaji';
  }
  document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
`;

const sesi = [];
try {
  /* ---------------- S1: create diakui, tarikan berikutnya GAGAL ---------------- */
  const A = await bukaSesi(PORT); sesi.push(A);
  console.log('--- S1: create diakui server, tarikan setelahnya gagal ---');
  await A.evaluate(PERSIAPAN(MOCK('[]', '{ failPullAfterCreate: true }')));
  const s1 = await A.evaluate(KIRIM('Gaji Identitas', '1500000') + `
    await new Promise(function (r) { setTimeout(r, 2500); });
    const store = window.financeStore;
    const lokal = store.getTransactions();
    return { serverRows: window.__srv.rows, lokal: lokal, queue: store.getSyncQueue().length, pullFailed: window.__srv.pullFailed };`);
  check('S1a) kondisi uji tercapai: create sukses, tarikan setelahnya gagal',
    s1.serverRows.length === 1 && s1.pullFailed === true && s1.lokal.length === 1,
    JSON.stringify({ server: s1.serverRows.length, pullFailed: s1.pullFailed, lokal: s1.lokal.length }));
  check('S1b) baris lokal memakai identitas SERVER (bukan id sementara tx-…)',
    s1.lokal.length === 1 && s1.lokal[0].id === s1.serverRows[0].transactionId,
    JSON.stringify({ idLokal: s1.lokal[0] && s1.lokal[0].id, idServer: s1.serverRows[0] && s1.serverRows[0].transactionId }));

  const s1c = await A.evaluate(`
    const store = window.financeStore;
    await window.app.deleteTransaction(store.getTransactions()[0].id);
    await new Promise(function (r) { setTimeout(r, 1500); });
    return { status: window.__srv.rows[0] ? window.__srv.rows[0].status : '', lokal: store.getTransactions().length, queue: store.getSyncQueue().length, posts: window.__srv.posts };`);
  check('S1c) hapus pada baris itu langsung ter-void di SERVER', s1c.status === 'voided' && s1c.lokal === 0 && s1c.queue === 0,
    JSON.stringify({ status: s1c.status, lokal: s1c.lokal, queue: s1c.queue }));

  const s1d = await A.evaluate(`
    const store = window.financeStore;
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 600); });
    return { lokal: store.getTransactions().length, queue: store.getSyncQueue().length };`);
  check('S1d) tarikan berikutnya TIDAK memunculkan kembali baris terhapus', s1d.lokal === 0 && s1d.queue === 0, JSON.stringify(s1d));
  await A.tutup();

  /* ---------------- S2: edit di jendela yang sama harus sampai ke server ---------------- */
  const B = await bukaSesi(PORT + 1); sesi.push(B);
  console.log('--- S2: edit setelah create (tarikan gagal) ---');
  await B.evaluate(PERSIAPAN(MOCK('[]', '{ failPullAfterCreate: true }')));
  const s2 = await B.evaluate(KIRIM('Judul Awal', '1500000') + `
    await new Promise(function (r) { setTimeout(r, 2500); });
    const store = window.financeStore;
    const baris = store.getTransactions()[0];
    const hasil = await window.app.updateTransactionWithSync(baris.id, {
      type: 'income', title: 'Judul Baru', amount: 1600000, category: 'Gaji', date: baris.date, wallet: 'Utama', note: ''
    });
    await new Promise(function (r) { setTimeout(r, 1800); });
    return { hasil: hasil, serverJudul: window.__srv.rows.map(function (r) { return r.title; }), serverNominal: window.__srv.rows.map(function (r) { return r.amountMinor; }), jumlahServer: window.__srv.rows.length, queue: store.getSyncQueue().length, lokalJudul: store.getTransactions().map(function (t) { return t.title; }) };`);
  check('S2) edit sampai ke server (judul & nominal berubah, TIDAK menambah baris)',
    s2.jumlahServer === 1 && s2.serverJudul[0] === 'Judul Baru' && s2.serverNominal[0] === 1600000,
    JSON.stringify({ jumlahServer: s2.jumlahServer, serverJudul: s2.serverJudul, serverNominal: s2.serverNominal }));
  check('S2b) antrean bersih & data lokal ikut berubah', s2.queue === 0 && s2.lokalJudul[0] === 'Judul Baru',
    JSON.stringify({ queue: s2.queue, lokalJudul: s2.lokalJudul }));
  await B.tutup();

  /* ---------------- S3: hapus saat pengiriman create masih berjalan ---------------- */
  const C = await bukaSesi(PORT + 2); sesi.push(C);
  console.log('--- S3: hapus saat create masih dalam perjalanan ---');
  await C.evaluate(PERSIAPAN(MOCK('[]', '{ delayMs: 700 }')));
  const s3 = await C.evaluate(`
    const store = window.financeStore;
    const janji = window.app.saveTransactionWithSync({ type: 'expense', title: 'Belanja Kilat', amount: 250000, category: 'Konsumsi', date: '2026-12-04', wallet: 'Utama', note: '' });
    await new Promise(function (r) { setTimeout(r, 220); });
    const sedang = store.getTransactions().slice();
    await window.app.deleteTransaction(sedang[0].id);
    await janji;
    await new Promise(function (r) { setTimeout(r, 900); });
    await window.app.processSyncQueue();
    await new Promise(function (r) { setTimeout(r, 1200); });
    return { idSaatHapus: sedang[0] && sedang[0].id, server: window.__srv.rows.map(function (r) { return { status: r.status, title: r.title }; }), lokal: store.getTransactions().length, queue: store.getSyncQueue().length, posts: window.__srv.posts };`);
  check('S3) hapus saat create masih berjalan tetap ter-void di SERVER',
    s3.server.length === 1 && s3.server[0].status === 'voided',
    JSON.stringify({ server: s3.server, queue: s3.queue }));
  check('S3b) lokal bersih & antrean tidak menyisakan pekerjaan', s3.lokal === 0 && s3.queue === 0,
    JSON.stringify({ lokal: s3.lokal, queue: s3.queue }));

  check('tanpa exception JavaScript di ketiga sesi',
    sesi.every((s) => s.errors.length === 0),
    JSON.stringify(sesi.map((s) => s.errors.slice(0, 1)).filter((e) => e.length)));
} catch (error) {
  check('verifikasi identitas create berjalan', false, error.message);
} finally {
  for (const s of sesi) await s.tutup();
}

const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI IDENTITAS CREATE: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
