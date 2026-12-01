/** Probe: mengapa submit tidak menghasilkan POST? Tangkap error dari jalur nyata. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 9991;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'cf-probe-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const consoleErrors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push((m.params.args || []).map(a => a.value || a.description || '').join(' ').slice(0, 200));
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push('EXC: ' + (m.params.exceptionDetails?.exception?.description || '').slice(0, 200));
});
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pend.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
await sleep(3000);

const out = await evaluate(`
  window.__srv = { rows: [], posts: [] };
  window.__token = 'uji';
  const real = window.CashflowApi;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  Object.assign(stub, real, {
    enabled: () => true, getToken: () => window.__token, setToken: () => {}, isAuthenticated: () => true,
    get: async (action) => (action === 'listCategories' ? { items: [
      { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' },
      { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' }] } : { items: window.__srv.rows }),
    post: async (action, payload) => {
      window.__srv.posts.push(action);
      const row = { transactionId: 'srv-' + (window.__srv.rows.length + 1), clientRef: payload.clientRef, type: payload.type, title: payload.title, amountMinor: payload.amountMinor, categoryId: payload.categoryId, transactionDate: payload.transactionDate, status: 'active', version: 1 };
      window.__srv.rows.push(row); return row;
    }
  });
  window.CashflowApi = stub;
  const store = window.financeStore;
  store.saveTransactions([]);
  if (store.clearSyncQueue) store.clearSyncQueue();
  localStorage.removeItem('cf.syncRetired.v1');

  // tangkap error dari processSyncQueue & saveTransactionWithSync
  const captured = { queueErrors: [], saveError: '' };
  const realProcess = window.app.processSyncQueue.bind(window.app);
  window.app.processSyncQueue = async function () {
    try { return await realProcess(); }
    catch (e) { captured.queueErrors.push(String(e && e.message)); throw e; }
  };

  // jalur NYATA: buka modal + dispatch submit pada form yang memiliki onsubmit
  window.app.openTxModal('income');
  document.getElementById('tx-input-amount').value = '1000000';
  document.getElementById('tx-input-title').value = 'Gaji November Probe';
  const cat = document.getElementById('tx-input-category');
  if (cat) { cat.value = 'Gaji'; }
  const form = document.getElementById('tx-form');
  const hasInline = form ? String(form.getAttribute('onsubmit') || '') : '(form tidak ada)';
  let dispatchError = '';
  try { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }
  catch (e) { dispatchError = String(e && e.message); }
  await new Promise(r => setTimeout(r, 2500));

  const local = store.getTransactions();
  return {
    hasInline: hasInline,
    dispatchError: dispatchError,
    queueErrors: captured.queueErrors,
    lastSyncError: window.app.lastSyncError || '',
    storageError: store.lastStorageError || '',
    submitting: window.app.txSubmitting === true,
    posts: window.__srv.posts,
    serverRows: window.__srv.rows.length,
    localRows: local.length,
    localTitles: local.map(t => t.title),
    localClientRefs: local.map(t => t.clientRef || '(tanpa)'),
    queue: store.getSyncQueue().map(q => ({ op: q.op, clientRef: q.clientRef, id: q.data && q.data.id }))
  };
`);
console.log(JSON.stringify(out, null, 2));
console.log('console errors:', JSON.stringify(consoleErrors.slice(0, 6), null, 1));
try { chrome.kill(); } catch { /* sudah mati */ }
await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
process.exit(0);
