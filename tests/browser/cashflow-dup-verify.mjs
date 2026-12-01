/** BATCH 17 P0: satu input = SATU transaksi (income & expense), tahan klik ganda/retry/reload/pull. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9961;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-dup-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); } });
const send = (method, params = {}, timeoutMs = 20000) => {
  const rid = id++;
  ws.send(JSON.stringify({ id: rid, method, params }));
  return new Promise((res, rej) => {
    // Timeout PER-SKENARIO: bila app/halaman tidak menjawab, skenario ini GAGAL dan
    // pengujian berlanjut ke skenario berikutnya (bukan menggantung seluruh suite).
    const timer = setTimeout(() => {
      if (pending.has(rid)) { pending.delete(rid); rej(new Error('timeout skenario (' + method + '>' + timeoutMs + 'ms)')); }
    }, timeoutMs);
    pending.set(rid, { resolve: (v) => { clearTimeout(timer); res(v); }, reject: (e) => { clearTimeout(timer); rej(e); } });
  });
};
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

const serverMock = `
  window.__srv = { rows: [], posts: [], failNext: false, dropAck: false };
  window.__token = 'uji';
  const real = window.CashflowApi;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  Object.assign(stub, real, {
    enabled: () => true, getToken: () => window.__token, setToken: () => {}, isAuthenticated: () => true,
    get: async (action) => {
      if (action === 'listCategories') return { items: [
        { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' },
        { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' } ] };
      return { items: window.__srv.rows.filter(r => r.status === 'active') };
    },
    post: async (action, payload) => {
      window.__srv.posts.push({ action, clientRef: payload.clientRef, title: payload.title });
      if (action === 'createTransaction') {
        // Idempotensi server: client_ref yang sama TIDAK membuat baris baru.
        const ref = payload.clientRef || '';
        if (ref) { const found = window.__srv.rows.find(r => r.clientRef === ref); if (found) return found; }
        const row = { transactionId: 'srv-' + (window.__srv.rows.length + 1), clientRef: ref, type: payload.type, title: payload.title, amountMinor: Number(payload.amountMinor) || 0, categoryId: payload.categoryId, transactionDate: payload.transactionDate, status: 'active', version: 1 };
        window.__srv.rows.push(row);
        if (window.__srv.dropAck) { window.__srv.dropAck = false; throw new Error('timeout setelah server menerima'); }
        return row;
      }
      return { ok: true };
    }
  });
  window.CashflowApi = stub;
`;

try {
  await send('Page.enable'); await send('Runtime.enable');
// Dialog pemblokir (alert/confirm dari validasi aplikasi) MEMBEKUKAN halaman di headless
// sehingga Runtime.evaluate tidak pernah kembali. Dismiss otomatis agar skenario lanjut.
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Page.javascriptDialogOpening') { send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); }
});
  await send('Page.navigate', { url: APP_URL });
  await new Promise(r => setTimeout(r, 2500));
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => {});
  for (let i = 0; i < 40; i += 1) { const ok = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ok) break; await sleep(250); }
  await evaluate(serverMock + 'window.financeStore.saveTransactions([]); window.financeStore.saveInvestments([]); if (window.financeStore.clearSyncQueue) window.financeStore.clearSyncQueue(); localStorage.removeItem("cf.syncRetired.v1"); return true;');

  const submit = (type, amount, title, clicks, opts = {}) => evaluate(`
window.__srv.dropAck = !!${opts.dropAckAfterAccept};
    window.app.openTxModal('${type}');
    document.getElementById('tx-input-amount').value = '${amount}';
    document.getElementById('tx-input-title').value = '${title}';
    // Harness: pastikan select memiliki opsi yang disediakan server tiruan (aplikasi mengisinya dari listCategories).
    const __cat = document.getElementById('tx-input-category');
    if (__cat) { const __want = ('${type}' === 'income') ? 'Gaji' : 'Konsumsi'; if (!Array.from(__cat.options).some(o => o.value === __want || o.textContent.trim() === __want)) { const __o = document.createElement('option'); __o.value = __want; __o.textContent = __want; __cat.appendChild(__o); } __cat.value = __want; }
    document.getElementById('tx-input-category').value = '${type === 'income' ? 'Gaji' : 'Konsumsi'}';
    const form = document.getElementById('tx-form');
    const ev = new Event('submit', { bubbles: true, cancelable: true });
    for (let i = 0; i < ${clicks}; i += 1) form.dispatchEvent(ev);   // klik cepat / Enter berulang
    await new Promise(r => setTimeout(r, 1200));
    return { posts: window.__srv.posts.filter(p => p.action === 'createTransaction').length, rows: window.__srv.rows.length, clientRefs: window.__srv.rows.map(r => r.clientRef), queue: window.financeStore.getSyncQueue().length, localRows: window.financeStore.getTransactions().length, localRefs: window.financeStore.getTransactions().map(t => t.clientRef || ''), submitting: window.app.txSubmitting === true };
  `);

  /* 1) SATU klik = satu transaksi (income Rp1.000.000) */
  const income = await submit('income', 1000000, 'Gaji November', 1);
  check('INCOME: satu pengiriman = satu baris di server', income.rows === 1, JSON.stringify(income));
  check('INCOME: clientRef unik & tercatat', new Set(income.clientRefs).size === 1 && String(income.clientRefs[0]).startsWith('cr-'), JSON.stringify(income.clientRefs));

  /* 2) Tiga kali submit cepat (klik ganda) tidak boleh menjadi 3 transaksi */
  const rapid = await submit('expense', 250000, 'Belanja cepat', 3);
  check('RAPID CLICK: 3 submit berturut-turut TIDAK menggandakan transaksi', rapid.rows === 2, JSON.stringify(rapid));

  /* 3) Setelah pull (reload data dari server) tidak ada penggandaan */
  const afterPull = await evaluate(`
    await window.app.syncFromSpreadsheet();
    await window.app.syncFromSpreadsheet();
    const store = window.financeStore;
    const list = store.getTransactions();
    const byTitle = {};
    list.forEach(t => { byTitle[t.title] = (byTitle[t.title] || 0) + 1; });
    return { serverRows: window.__srv.rows.length, localRows: list.length, byTitle: byTitle, totalIncome: list.filter(t => t.type === 'income').reduce((a, t) => a + (Number(t.amount) || 0), 0) };
  `);
  check('PULL: jumlah baris lokal tidak melebihi server (tidak ada duplikat)', afterPull.localRows <= afterPull.serverRows, JSON.stringify(afterPull.byTitle));
  check('PULL: tidak ada judul yang muncul lebih dari sekali', Object.values(afterPull.byTitle).every((n) => n === 1), JSON.stringify(afterPull.byTitle));
  check('PULL: total pemasukan tepat Rp1.000.000 (bukan 3x)', afterPull.totalIncome === 1000000, String(afterPull.totalIncome));

  /* 4) Timeout SETELAH server menerima (ack hilang) -> retry HARUS memakai clientRef yang sama */
const timeout = await submit('expense', 75000, 'Belanja timeout', 1, { dropAckAfterAccept: true });
const timeoutRetry = await evaluate(`
  const ref = (window.__srv.rows.find(r => r.title === "Belanja timeout") || {}).clientRef || "";
  const qBefore = window.financeStore.getSyncQueue().map(q => q.clientRef);
  await window.app.processSyncQueue();
  await new Promise(r => setTimeout(r, 800));
  await window.app.processSyncQueue();
  const rows = window.__srv.rows.filter(r => r.title === "Belanja timeout");
  const local = window.financeStore.getTransactions().filter(t => t.title === "Belanja timeout");
  return { serverRows: rows.length, serverRefs: rows.map(r => r.clientRef), refAsli: ref, queuedRefs: qBefore, queueAfter: window.financeStore.getSyncQueue().length, localRows: local.length, localRefs: local.map(t => t.clientRef || ""), submitting: window.app.txSubmitting === true };
`);
const idA = await evaluate(`
  const posts = window.__srv.posts.filter(p => p.action === 'createTransaction' && p.title === 'Belanja timeout');
  const rows = window.__srv.rows.filter(r => r.title === 'Belanja timeout');
  return { postCount: posts.length, postRefs: posts.map(p => p.clientRef), rowCount: rows.length, rowRefs: rows.map(r => r.clientRef), uniqueRowRefs: Array.from(new Set(rows.map(r => r.clientRef))).length };
`);
check('TIMEOUT A: satu IDENTITAS transaksi (satu clientRef) di server — idempotensi client_ref terbukti', idA.postCount >= 1 && idA.uniqueRowRefs === 1 && idA.rowRefs.every(r => r === idA.postRefs[0]), JSON.stringify(idA));
check('TIMEOUT B: retry memakai clientRef YANG SAMA (identitas stabil)', timeoutRetry.refAsli && timeoutRetry.serverRefs.length === 1 && timeoutRetry.serverRefs[0] === timeoutRetry.refAsli, JSON.stringify({ ref: timeoutRetry.refAsli, server: timeoutRetry.serverRefs }));
check('TIMEOUT C: retry TIDAK membuat transaksi kedua di server', timeoutRetry.serverRows === 1, JSON.stringify(timeoutRetry.serverRefs));
check('TIMEOUT D: antrean bersih setelah pemulihan (acknowledgment benar)', timeoutRetry.queueAfter === 0, JSON.stringify({ before: timeoutRetry.queuedRefs, after: timeoutRetry.queueAfter }));
check('TIMEOUT E: tidak ada baris LOKAL ganda', timeoutRetry.localRows === 1, JSON.stringify({ local: timeoutRetry.localRows, refs: timeoutRetry.localRefs }));
check('TIMEOUT G: penjaga pengiriman kembali false', timeoutRetry.submitting === false && timeout.submitting === false, JSON.stringify({ setelahRetry: timeoutRetry.submitting, saatSubmit: timeout.submitting }));

  /* 5) Reload halaman -> tidak menggandakan */
  await send('Page.reload');
  await sleep(2500);
  await evaluate(serverMock + 'return true;');
  const afterReload = await evaluate(`
    await window.app.syncFromSpreadsheet();
    const list = window.financeStore.getTransactions();
    const titles = {}; list.forEach(t => { titles[t.title] = (titles[t.title] || 0) + 1; });
    return { localRows: list.length, titles: titles };
  `);
  check('RELOAD: tidak ada penggandaan setelah muat ulang halaman', Object.values(afterReload.titles).every((n) => n === 1), JSON.stringify(afterReload));
} catch (error) {
  check('uji duplikasi berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}
const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL UJI DUPLIKASI: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((r) => !r.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
