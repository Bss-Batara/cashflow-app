/** AUDIT INTEGRITAS (final, kunci & path yang benar):
 *  A) submit=1; hapus mem-void di server; B) TIDAK muncul kembali lintas perangkat;
 *  C) offline->online tepat sekali; D) antrean bertahan saat aplikasi ditutup; E) backup/restore utuh. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 9691;
const KEY = 'cashflow_sync_queue_v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const MOCK = (rowsJson, online) => `
  window.__srv = { rows: ${rowsJson}, posts: [], online: ${online ? 'true' : 'false'} };
  window.__token = 'uji';
  const real = window.CashflowApi;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  const rows = window.__srv.rows;
  Object.assign(stub, real, {
    enabled: function () { return true; }, getToken: function () { return window.__token; }, setToken: function () {}, isAuthenticated: function () { return true; },
    get: async function (action) {
      if (action === 'listCategories') { return { items: [ { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' }, { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' } ] }; }
      return { items: rows.filter(function (r) { return r.status !== 'voided'; }) };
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
  const profile = mkdtempSync(path.join(tmpdir(), 'cf-aud3-'));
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
  /* ---------- PERANGKAT A ---------- */
  const A = await bukaSesi();
  console.log('--- Perangkat A ---');
  await A.evaluate(MOCK('[]', true) + `const store = window.financeStore; store.saveTransactions([]); if (store.clearSyncQueue) store.clearSyncQueue(); localStorage.removeItem('${KEY}'); localStorage.removeItem('cf.syncRetired.v1'); return true;`);
  const a1 = await A.evaluate(`
    const store = window.financeStore;
    window.app.openTxModal('income');
    document.getElementById('tx-input-amount').value = '1000000';
    document.getElementById('tx-input-title').value = 'Gaji Audit';
    const cat = document.getElementById('tx-input-category');
    if (cat) { if (!Array.from(cat.options).some(function (o) { return o.value === 'Gaji'; })) { const o = document.createElement('option'); o.value = 'Gaji'; o.textContent = 'Gaji'; cat.appendChild(o); } cat.value = 'Gaji'; }
    document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(function (r) { setTimeout(r, 2200); });
    const lokal = store.getTransactions();
    return { server: window.__srv.rows.length, lokal: lokal.length, queue: store.getSyncQueue().length };`);
  check('A1) satu submit = tepat satu transaksi (server & lokal), antrean bersih', a1.server === 1 && a1.lokal === 1 && a1.queue === 0, JSON.stringify(a1));

  const a2 = await A.evaluate(`
    const store = window.financeStore;
    await window.app.deleteTransaction(store.getTransactions()[0].id);
    await new Promise(function (r) { setTimeout(r, 900); });
    return { lokal: store.getTransactions().length, queue: store.getSyncQueue().length, status: window.__srv.rows[0] ? window.__srv.rows[0].status : '', serverRows: window.__srv.rows };`);
  check('A2) hapus: hilang di lokal DAN di-void di server (tidak aktif lagi)', a2.lokal === 0 && a2.status === 'voided' && a2.queue === 0, JSON.stringify({ lokal: a2.lokal, status: a2.status, queue: a2.queue }));
  const serverSetelah = a2.serverRows;
  await A.tutup();

  /* ---------- PERANGKAT B: database sama + salinan lokal lama ---------- */
  const B = await bukaSesi();
  console.log('--- Perangkat B (lokal lama + database sama) ---');
  await B.evaluate(MOCK(JSON.stringify(serverSetelah), true) + `
    const store = window.financeStore;
    store.saveTransactions([{ id: 'srv-1', type: 'income', title: 'Gaji Audit', amount: 1000000, category: 'Gaji', date: '2026-11-05', wallet: 'Bank', note: '', clientRef: 'cr-lama' }]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.syncRetired.v1');
    return true;`);
  const b1 = await B.evaluate(`
    const store = window.financeStore;
    await window.app.syncFromSpreadsheet();
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 500); });
    return { lokal: store.getTransactions().length, queue: store.getSyncQueue().length };`);
  check('B1) transaksi yang DIHAPUS di perangkat lain TIDAK muncul kembali', b1.lokal === 0, JSON.stringify(b1));
  check('B2) tidak ada pengantrean ulang otomatis', b1.queue === 0, JSON.stringify({ queue: b1.queue }));

  /* ---------- OFFLINE -> (tutup) -> ONLINE ---------- */
  const off = await B.evaluate(`
    const store = window.financeStore;
    window.__srv.online = false;
    window.app.openTxModal('expense');
    document.getElementById('tx-input-amount').value = '250000';
    document.getElementById('tx-input-title').value = 'Belanja Offline';
    const cat = document.getElementById('tx-input-category');
    if (cat) { if (!Array.from(cat.options).some(function (o) { return o.value === 'Konsumsi'; })) { const o = document.createElement('option'); o.value = 'Konsumsi'; o.textContent = 'Konsumsi'; cat.appendChild(o); } cat.value = 'Konsumsi'; }
    document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(function (r) { setTimeout(r, 1500); });
    return { lokal: store.getTransactions().length, queue: store.getSyncQueue().length, tersimpan: (localStorage.getItem('${KEY}') || '').length > 0 };`);
  check('B3) OFFLINE: transaksi aman di lokal + antrean TERSIMPAN di localStorage', off.lokal === 1 && off.queue === 1 && off.tersimpan === true, JSON.stringify(off));
  const serverSebelumOnline = await B.evaluate(`return JSON.stringify(window.__srv.rows);`);

  await B.reload();   // tiru aplikasi ditutup lalu dibuka
  const setelahBuka = await B.evaluate(`
    const store = window.financeStore;
    let jml = 0; try { jml = JSON.parse(localStorage.getItem('${KEY}') || '[]').length; } catch (e) { jml = -1; }
    return { queueSetelahBuka: store.getSyncQueue().length, queueDiStorage: jml, kunciMacet: window.app.queueRunning === true };`);
  check('B4) aplikasi ditutup & dibuka: antrean TIDAK hilang (lokal+storage)', setelahBuka.queueSetelahBuka === 1 && setelahBuka.queueDiStorage === 1 && setelahBuka.kunciMacet === false, JSON.stringify(setelahBuka));

  await B.evaluate(MOCK(serverSebelumOnline, true));
  const on = await B.evaluate(`
    const store = window.financeStore;
    window.dispatchEvent(new Event('online'));
    await new Promise(function (r) { setTimeout(r, 1200); });
    if (store.getSyncQueue().length) { await window.app.processSyncQueue(); }
    await new Promise(function (r) { setTimeout(r, 900); });
    const aktif = window.__srv.rows.filter(function (r) { return r.status !== 'voided' && r.title === 'Belanja Offline'; });
    return { queue: store.getSyncQueue().length, serverAktif: aktif.length, lokal: store.getTransactions().filter(function (t) { return t.title === 'Belanja Offline'; }).length, kunci: window.app.queueRunning === true };`);
  check('B5) ONLINE kembali: terkirim otomatis, tepat SATU di server, antrean bersih', on.queue === 0 && on.serverAktif === 1 && on.lokal === 1, JSON.stringify(on));
  check('B6) kunci proses tidak macet setelah selesai', on.kunci === false, String(on.kunci));

  /* ---------- backup & restore (memakai fungsi asli store) ---------- */
  const cad = await B.evaluate(`
    const store = window.financeStore;
    const sebelum = store.getTransactions().length;
    const teks = store.exportJSON();
    const punyaQueue = String(teks).indexOf('syncQueue') >= 0;
    store.saveTransactions([]);
    const kosong = store.getTransactions().length;
    const validasi = store.validateBackup(teks);
    const hasil = store.restoreBackup(teks);
    return { sebelum: sebelum, kosong: kosong, kembali: store.getTransactions().length, punyaQueue: punyaQueue, valid: validasi && validasi.valid, sukses: hasil && hasil.success, restoredTx: hasil && hasil.restored ? hasil.restored.transactions : null };`);
  check('B7) BACKUP/RESTORE: validasi lulus, restore sukses, & jumlah transaksi kembali utuh', cad.valid === true && cad.sukses === true && cad.kembali === cad.sebelum && cad.sebelum > 0 && cad.restoredTx === cad.sebelum, JSON.stringify(cad));
  check('B8) berkas backup memuat antrean sinkronisasi', cad.punyaQueue === true, String(cad.punyaQueue));
  check('tanpa exception JavaScript di kedua perangkat', A.errors.length === 0 && B.errors.length === 0, JSON.stringify([A.errors.slice(0, 1), B.errors.slice(0, 1)]));
  await B.tutup();
} catch (error) { check('audit berjalan', false, error.message); }

const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL AUDIT INTEGRITAS: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
