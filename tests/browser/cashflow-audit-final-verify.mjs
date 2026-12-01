/** AUDIT FINAL: tombstone (bukti hapus) + tanpa data hilang + backup lama tetap bisa dipulihkan. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 9661;
const KEY = 'cashflow_sync_queue_v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

/** Mock meniru backend: menghormati includeVoided seperti Transactions.gs. */
const MOCK = (rowsJson, online) => `
  window.__srv = { rows: ${rowsJson}, posts: [], online: ${online ? 'true' : 'false'} };
  window.__token = 'uji';
  const real = window.CashflowApi;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  const rows = window.__srv.rows;
  Object.assign(stub, real, {
    enabled: function () { return true; }, getToken: function () { return window.__token; }, setToken: function () {}, isAuthenticated: function () { return true; },
    get: async function (action, payload) {
      if (action === 'listCategories') { return { items: [ { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' }, { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' } ] }; }
      const includeVoided = payload && (payload.includeVoided === true || payload.includeVoided === 'true');
      const items = rows.filter(function (r) { return includeVoided ? true : r.status !== 'voided'; });
      window.__srv.includeVoidedDiminta = window.__srv.includeVoidedDiminta || includeVoided;
      return { items: items };
    },
    post: async function (action, payload) {
      window.__srv.posts.push({ action: action, clientRef: payload.clientRef });
      if (!window.__srv.online) { const e = new Error('jaringan terputus'); e.offline = true; throw e; }
      if (action === 'createTransaction') {
        const ref = payload.clientRef || '';
        if (ref) { const f = rows.find(function (r) { return r.clientRef === ref; }); if (f) { return f; } }
        const row = { transactionId: 'srv-' + (rows.length + 1), clientRef: ref, type: payload.type, title: payload.title, amountMinor: payload.amountMinor, categoryId: payload.categoryId, transactionDate: payload.transactionDate, status: 'active', version: 1 };
        rows.push(row); return row;
      }
      if (action === 'voidTransaction' || action === 'deleteTransaction') {
        const id = payload.transactionId || payload.id;
        const f = rows.find(function (r) { return r.transactionId === id; });
        if (f) { f.status = 'voided'; f.version = (f.version || 1) + 1; return { transactionId: id, status: 'voided' }; }
        const e = new Error('Transaction not found'); e.permanent = true; throw e;
      }
      if (action === 'updateTransaction') { const f = rows.find(function (r) { return r.transactionId === (payload.transactionId || payload.id); }); if (f && payload.title) { f.title = payload.title; } return f || { ok: true }; }
      return { ok: true };
    }
  });
  window.CashflowApi = stub;
  return true;
`;

const bukaSesi = async () => {
  const profile = mkdtempSync(path.join(tmpdir(), 'cf-fin-'));
  const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let page = null;
  for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 1; const pend = new Map(); const errors = [];
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => { }); if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 130)); });
  var send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
  const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(2600);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => { });
  return { evaluate, errors, reload: async () => { await send('Page.reload', {}); await sleep(2600); }, tutup: async () => { try { chrome.kill(); } catch { /* mati */ } await sleep(250); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } } };
};

try {
  /* ===== PERANGKAT A: buat lalu hapus ===== */
  const A = await bukaSesi();
  await A.evaluate(MOCK('[]', true) + `const store = window.financeStore; store.saveTransactions([]); if (store.clearSyncQueue) store.clearSyncQueue(); localStorage.removeItem('${KEY}'); localStorage.removeItem('cf.voided.v1'); localStorage.removeItem('cf.syncRetired.v1'); return true;`);
  const a1 = await A.evaluate(`
    const store = window.financeStore;
    window.app.openTxModal('income');
    document.getElementById('tx-input-amount').value = '1000000';
    document.getElementById('tx-input-title').value = 'Gaji Audit';
    const cat = document.getElementById('tx-input-category');
    if (cat) { if (!Array.from(cat.options).some(function (o) { return o.value === 'Gaji'; })) { const o = document.createElement('option'); o.value = 'Gaji'; o.textContent = 'Gaji'; cat.appendChild(o); } cat.value = 'Gaji'; }
    document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(function (r) { setTimeout(r, 2200); });
    return { server: window.__srv.rows.length, lokal: store.getTransactions().length, queue: store.getSyncQueue().length };`);
  check('A1) satu submit = tepat satu transaksi (server & lokal), antrean bersih', a1.server === 1 && a1.lokal === 1 && a1.queue === 0, JSON.stringify(a1));

  const a2 = await A.evaluate(`
    const store = window.financeStore;
    await window.app.deleteTransaction(store.getTransactions()[0].id);
    await new Promise(function (r) { setTimeout(r, 900); });
    const tomb = JSON.parse(localStorage.getItem('cf.voided.v1') || '[]');
    return { lokal: store.getTransactions().length, queue: store.getSyncQueue().length, status: window.__srv.rows[0].status, tombstones: tomb.length, serverRows: window.__srv.rows };`);
  check('A2) hapus: hilang lokal + di-void di server + TOMBSTONE tercatat', a2.lokal === 0 && a2.status === 'voided' && a2.tombstones >= 1 && a2.queue === 0, JSON.stringify({ lokal: a2.lokal, status: a2.status, tomb: a2.tombstones }));
  const serverSetelah = a2.serverRows;
  await A.tutup();

  /* ===== PERANGKAT B: salinan lokal lama + database sama (server KIRIM baris voided) ===== */
  const B = await bukaSesi();
  await B.evaluate(MOCK(JSON.stringify(serverSetelah), true) + `
    const store = window.financeStore;
    store.saveTransactions([{ id: 'srv-1', type: 'income', title: 'Gaji Audit', amount: 1000000, category: 'Gaji', date: '2026-11-05', wallet: 'Bank', note: '', clientRef: 'cr-lama' }]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.voided.v1');
    return true;`);
  const b1 = await B.evaluate(`
    const store = window.financeStore;
    await window.app.syncFromSpreadsheet();
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 500); });
    const tomb = JSON.parse(localStorage.getItem('cf.voided.v1') || '[]');
    return { lokal: store.getTransactions().length, tombstones: tomb.length, includeVoidedDiminta: window.__srv.includeVoidedDiminta === true, queue: store.getSyncQueue().length };`);
  check('B1) klien MEMINTA includeVoided (menerima bukti hapus dari server)', b1.includeVoidedDiminta === true, String(b1.includeVoidedDiminta));
  check('B2) tombstone dari server dicatat di perangkat ini', b1.tombstones >= 1, String(b1.tombstones));
  check('B3) transaksi yang dihapus di perangkat lain TIDAK muncul kembali', b1.lokal === 0, JSON.stringify({ lokal: b1.lokal }));
  check('B4) tidak ada pengantrean ulang otomatis', b1.queue === 0, String(b1.queue));

  /* ===== TANPA bukti hapus: baris lokal TIDAK boleh hilang (anti data-loss) ===== */
  const tanpaBukti = await B.evaluate(`
    const store = window.financeStore;
    store.saveTransactions([{ id: 'lokal-tanpa-bukti', type: 'expense', title: 'Data Lama Lokal', amount: 7777, category: 'Konsumsi', date: '2026-11-20', wallet: '', note: '' }]);
    await window.app.syncFromSpreadsheet();
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 400); });
    const ada = store.getTransactions().some(function (t) { return t.title === 'Data Lama Lokal'; });
    return { jumlah: store.getTransactions().length, adaTanpaBukti: ada };`);
  check('B5) TANPA bukti hapus: baris lokal tetap dipertahankan (tidak ada data hilang)', tanpaBukti.adaTanpaBukti === true, JSON.stringify(tanpaBukti));

  /* ===== backup: baris lama bertanggal tidak valid tetap bisa dipulihkan ===== */
  const cad = await B.evaluate(`
    const store = window.financeStore;
    const sebelum = store.getTransactions().length;
    const teks = store.exportJSON();
    const obj = JSON.parse(teks);
    obj.transactions.forEach(function (t) { t.date = ''; });        // tiru berkas backup lama
    const teksLama = JSON.stringify(obj);
    const v = store.validateBackup(teksLama);
    const hasil = store.restoreBackup(teksLama);
    return { sebelum: sebelum, valid: v && v.valid, dinormalkan: v && v.normalized ? v.normalized : 0, sukses: hasil && hasil.success, kembali: store.getTransactions().length, tanggalSah: store.getTransactions().every(function (t) { return /^\\d{4}-\\d{2}-\\d{2}$/.test(String(t.date)); }) };`);
  check('B6) BACKUP LAMA (tanggal kosong) dinormalisasi, tidak ditolak', cad.valid === true && cad.sukses === true && cad.dinormalkan >= 1, JSON.stringify(cad));
  check('B7) restore utuh & semua tanggal sah setelah normalisasi', cad.kembali === cad.sebelum && cad.tanggalSah === true, JSON.stringify(cad));

  /* ===== penyimpanan menormalkan baris tidak valid ===== */
  const simpan = await B.evaluate(`
    const store = window.financeStore;
    store.saveTransactions([{ id: 'x1', type: 'salah', title: '   ', amount: -5, date: 'tidak-valid' }]);
    const t = store.getTransactions().find(function (x) { return x.id === 'x1'; });
    return { type: t.type, title: t.title, amount: t.amount, tanggalSah: /^\\d{4}-\\d{2}-\\d{2}$/.test(String(t.date)) };`);
  check('B8) baris tidak valid dinormalkan saat disimpan (tidak pernah merusak backup)', simpan.tanggalSah === true && (simpan.type === 'income' || simpan.type === 'expense') && simpan.amount >= 0 && String(simpan.title).trim().length > 0, JSON.stringify(simpan));
  check('tanpa exception JavaScript di kedua perangkat', A.errors.length === 0 && B.errors.length === 0, JSON.stringify([A.errors.slice(0, 1), B.errors.slice(0, 1)]));
  await B.tutup();
} catch (error) { check('audit berjalan', false, error.message); }

const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL AUDIT FINAL: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
