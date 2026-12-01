/** P0 verifikasi: skenario pengguna (expense Rp1.000.000 tanggal 2000-01-27) TANPA clientRef dari server.
 *  Harus: 1 record (bukan 2), total Rp1.000.000 (bukan 2.000.000), dan GRAFIK tetap tampil. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 9951;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-p0fix-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; }
  if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => { });
  if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 160));
});
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => { });

  const hasil = await evaluate(`
    // Mock meniru backend yang BELUM mengembalikan clientRef pada listTransactions
    window.__srv = { rows: [], posts: [] };
    window.__token = 'uji';
    const real = window.CashflowApi;
    const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
    Object.assign(stub, real, {
      enabled: () => true, getToken: () => window.__token, setToken: () => {}, isAuthenticated: () => true,
      get: async (action) => (action === 'listCategories'
        ? { items: [ { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' } ] }
        : { items: window.__srv.rows.map(r => ({ transactionId: r.transactionId, type: r.type, title: r.title, amountMinor: r.amountMinor, categoryId: r.categoryId, transactionDate: r.transactionDate, status: 'active', version: 1 })) }), // <-- clientRef SENGAJA tidak dikembalikan
      post: async (action, payload) => {
        window.__srv.posts.push({ action, clientRef: payload.clientRef });
        if (action === 'createTransaction') {
          const ref = payload.clientRef || '';
          if (ref) { const f = window.__srv.rows.find(r => r.clientRef === ref); if (f) return f; }  // idempotensi server
          const row = { transactionId: 'srv-' + (window.__srv.rows.length + 1), clientRef: ref, type: payload.type, title: payload.title, amountMinor: payload.amountMinor, categoryId: payload.categoryId, transactionDate: payload.transactionDate, status: 'active', version: 1 };
          window.__srv.rows.push(row); return row;
        }
        return { ok: true };
      }
    });
    window.CashflowApi = stub;
    const store = window.financeStore;
    store.saveTransactions([]); store.saveInvestments([]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.syncRetired.v1');
    localStorage.removeItem('cf.dateRange.v1');

    // ===== SKENARIO PENGGUNA: pengeluaran Rp1.000.000 tanggal 2000-01-27 (di luar rentang aktif) =====
    window.app.openTxModal('expense');
    document.getElementById('tx-input-amount').value = '1000000';
    document.getElementById('tx-input-title').value = 'Belanja Uji 2000';
    document.getElementById('tx-input-date').value = '2000-01-27';
    const cat = document.getElementById('tx-input-category');
    if (cat) {
      if (!Array.from(cat.options).some(o => o.value === 'Konsumsi')) { const o = document.createElement('option'); o.value = 'Konsumsi'; o.textContent = 'Konsumsi'; cat.appendChild(o); }
      cat.value = 'Konsumsi';
    }
    document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 2500));
    await window.app.syncFromSpreadsheet();     // tarik dari server (clientRef tidak dikembalikan)
    await window.app.syncFromSpreadsheet();
    await new Promise(r => setTimeout(r, 400));

    const lokal = store.getTransactions();
    const totalLokal = lokal.filter(t => t.type === 'expense').reduce((a, t) => a + (Number(t.amount) || 0), 0);

    // grafik pengeluaran (data ada, tapi di luar rentang -> harus tetap tampil via fallback)
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 900));
    const exp = document.getElementById('expense-history-chart');
    const expPainted = exp ? (() => { const c = exp.getContext('2d'); const d = c.getImageData(0, 0, exp.width, exp.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) { n += 1; if (n > 300) break; } return n; })() : -1;
    const expVisible = exp ? getComputedStyle(exp).display !== 'none' : false;
    const expRows = document.querySelectorAll('#expense-list-container > *').length;

    return {
      serverRows: window.__srv.rows.length,
      serverPosts: window.__srv.posts.filter(p => p.action === 'createTransaction').length,
      localRows: lokal.length,
      localJudul: lokal.filter(t => t.title === 'Belanja Uji 2000').length,
      totalLokal: totalLokal,
      queue: store.getSyncQueue().length,
      expPainted: expPainted, expVisible: expVisible, expRows: expRows
    };
  `);
  console.log('  data:', JSON.stringify(hasil));
  check('P0-1: satu input = SATU baris di server (bukan 2)', hasil.serverRows === 1, `server=${hasil.serverRows}`);
  check('P0-2: satu input = SATU baris lokal (bukan 2)', hasil.localJudul === 1 && hasil.localRows === 1, `lokal=${hasil.localRows}`);
  check('P0-3: total pengeluaran Rp1.000.000 (BUKAN Rp2.000.000)', hasil.totalLokal === 1000000, String(hasil.totalLokal));
  check('P0-4: antrean tuntas (tidak ada sisa menggantung)', hasil.queue === 0, `queue=${hasil.queue}`);
  check('P0-5: GRAFIK pengeluaran TAMPIL meski tanggal di luar rentang', hasil.expVisible === true && hasil.expPainted > 100, JSON.stringify({ visible: hasil.expVisible, painted: hasil.expPainted }));
  check('P0-6: daftar pengeluaran tetap menampilkan transaksi tersebut', hasil.expRows >= 1, `rows=${hasil.expRows}`);
  check('P0-7: tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi P0 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}
const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL P0 FIX (skenario pengguna): ${passed}/${results.length} lulus ===`);
for (const it of results.filter((r) => !r.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
