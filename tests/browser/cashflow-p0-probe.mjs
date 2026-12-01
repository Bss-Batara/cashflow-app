/** P0 containment probe (staging/mock, TANPA data produksi):
 *  1) Apakah duplikasi 2x = baris server nyata, atau representasi UI?
 *  2) Apakah rentang data yang basi menyembunyikan riwayat pemasukan, pengeluaran, dan grafik tabungan?
 *  Tidak mengubah kode aplikasi; hanya membaca keadaan. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 9971;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'cf-p0probe-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; }
  if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
});
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
await sleep(3000);
await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => {});

const out = await evaluate(`
  // mock server: menyimpan baris & dedupe berdasarkan clientRef (seperti backend nyata)
  window.__srv = { rows: [], posts: [] };
  window.__token = 'uji';
  const real = window.CashflowApi;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  Object.assign(stub, real, {
    enabled: () => true, getToken: () => window.__token, setToken: () => {}, isAuthenticated: () => true,
    get: async (action) => (action === 'listCategories'
      ? { items: [ { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' }, { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' } ] }
      : { items: window.__srv.rows.filter(r => r.status === 'active') }),
    post: async (action, payload) => {
      window.__srv.posts.push({ action, clientRef: payload.clientRef, title: payload.title });
      if (action === 'createTransaction') {
        const ref = payload.clientRef || '';
        if (ref) { const f = window.__srv.rows.find(r => r.clientRef === ref); if (f) return f; }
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

  const pad = (n) => String(n).padStart(2, '0');
  const d = new Date();
  const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

  // 1) SUBMIT NYATA satu pemasukan Rp1.000.000 (jalur UI: form + handler)
  window.app.openTxModal('income');
  document.getElementById('tx-input-amount').value = '1000000';
  document.getElementById('tx-input-title').value = 'Gaji Probe';
  const cat = document.getElementById('tx-input-category');
  if (cat) {
    if (!Array.from(cat.options).some(o => o.value === 'Gaji')) { const o = document.createElement('option'); o.value = 'Gaji'; o.textContent = 'Gaji'; cat.appendChild(o); }
    cat.value = 'Gaji';
  }
  document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 2500));

  // 2) data tabungan (untuk grafik histori)
  store.saveInvestments([{ id: 'inv1', name: 'Dana Darurat', code: 'DD', category: 'Dana Darurat', buyPrice: 500000, currentPrice: 500000, units: 1, unitMultiplier: 1, unitName: 'unit', dateBought: today, notes: '' }]);

  const hitung = () => ({
    serverRows: window.__srv.rows.length,
    serverRowsJudul: window.__srv.rows.filter(r => r.title === 'Gaji Probe').length,
    localRows: store.getTransactions().length,
    localJudul: store.getTransactions().filter(t => t.title === 'Gaji Probe').length,
    localRefs: store.getTransactions().filter(t => t.title === 'Gaji Probe').map(t => t.clientRef || '(tanpa)'),
    queue: store.getSyncQueue().length,
    posts: window.__srv.posts.filter(p => p.action === 'createTransaction').length
  });

  // 3) render dengan rentang DEFAULT (bulan berjalan -> hari ini)
  window.cashflowDateRange.reset();
  window.app.navigateTo('income'); window.app.render();
  await new Promise(r => setTimeout(r, 700));
  const incomeDefault = {
    itemPemasukan: document.querySelectorAll('#income-list-container > *').length,
    munculGaji: (document.getElementById('view-income').innerText.match(/Gaji Probe/g) || []).length,
    totalTeks: (document.getElementById('income-total-val') || {}).textContent || ''
  };
  window.app.navigateTo('expenses'); window.app.render();
  await new Promise(r => setTimeout(r, 500));
  const expenseDefault = document.querySelectorAll('#expense-list-container > *').length;
  window.app.navigateTo('portfolio'); window.app.render();
  await new Promise(r => setTimeout(r, 700));
  const savCanvas = document.getElementById('savings-history-chart');
  const savPainted = savCanvas ? (() => { const c = savCanvas.getContext('2d'); const v = c.getImageData(0, 0, savCanvas.width, savCanvas.height).data; let n = 0; for (let i = 3; i < v.length; i += 4) if (v[i] !== 0) { n += 1; if (n > 300) break; } return n; })() : -1;

  // 4) render dengan rentang BASI (bulan lalu -> kemarin) — hipotesis penyebab "riwayat hilang"
  const staleFrom = (() => { const x = new Date(); x.setMonth(x.getMonth() - 1, 1); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-01'; })();
  const staleTo = (() => { const x = new Date(); x.setDate(x.getDate() - 1); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); })();
  window.cashflowDateRange.set(staleFrom, staleTo);
  window.app.navigateTo('income'); window.app.render();
  await new Promise(r => setTimeout(r, 600));
  const incomeStale = {
    itemPemasukan: document.querySelectorAll('#income-list-container > *').length,
    munculGaji: (document.getElementById('view-income').innerText.match(/Gaji Probe/g) || []).length,
    totalTeks: (document.getElementById('income-total-val') || {}).textContent || ''
  };
  window.app.navigateTo('portfolio'); window.app.render();
  await new Promise(r => setTimeout(r, 600));
  const savCanvas2 = document.getElementById('savings-history-chart');
  const savPaintedStale = savCanvas2 ? (() => { const c = savCanvas2.getContext('2d'); const v = c.getImageData(0, 0, savCanvas2.width, savCanvas2.height).data; let n = 0; for (let i = 3; i < v.length; i += 4) if (v[i] !== 0) { n += 1; if (n > 300) break; } return n; })() : -1;

  return {
    hitung: hitung(),
    incomeDefault: incomeDefault, expenseDefault: expenseDefault, savPainted: savPainted,
    rangeBasi: { from: staleFrom, to: staleTo },
    incomeStale: incomeStale, savPaintedStale: savPaintedStale
  };
`);
console.log(JSON.stringify(out, null, 2));
try { chrome.kill(); } catch { /* sudah mati */ }
await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
process.exit(0);
