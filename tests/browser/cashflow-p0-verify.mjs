/** Verifikasi P0: transaksi lokal TIDAK hilang saat pull, + kejujuran kegagalan penyimpanan. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9921;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-p0-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception'); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  // Server tiruan yang mengembalikan DAFTAR KOSONG (mensimulasikan baris yang tidak ada di server)
  await evaluate(`
    window.__token = 'uji-token';
    const real = window.CashflowApi;
    const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
    Object.assign(stub, real, {
      enabled: () => true, getToken: () => window.__token, setToken: (t) => { window.__token = t || ''; }, isAuthenticated: () => true,
      get: async (action) => (action === 'listCategories' ? { items: [{ categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' }] } : { items: [] }),
      post: async () => ({ transactionId: 'srv-x', status: 'active', version: 1 })
    });
    window.CashflowApi = stub;
    window.financeStore.clearSyncQueue ? window.financeStore.clearSyncQueue() : null;
    window.financeStore.saveTransactions([]);
    window.financeStore.saveInvestments([]);
    localStorage.removeItem('cf.syncRetired.v1');
    return true;
  `);

  /* 1) Transaksi lokal tanpa entri antrean → TIDAK boleh hilang setelah pull */
  const t1 = await evaluate(`
    const store = window.financeStore;
    const row = { id: 'local-tanpa-antrean', type: 'expense', title: 'Tersimpan lokal saja', amount: 7777, category: 'Konsumsi', date: store.todayLocalIso_(), wallet: 'Tunai', note: '' };
    store.saveTransactions([row]);
    const before = store.getTransactions().length;
    await window.app.syncFromSpreadsheet();          // pull dari server (daftar kosong)
    const after = store.getTransactions();
    return { before: before, after: after.length, found: after.some(t => t.title === 'Tersimpan lokal saja'), amount: (after.find(t => t.title === 'Tersimpan lokal saja') || {}).amount, persisted: JSON.parse(localStorage.getItem('cf.transactions.v1') || localStorage.getItem(Object.keys(localStorage).find(k => /transaction/i.test(k)) || '') || '[]').length };
  `);
  check('P0: transaksi lokal tanpa antrean TIDAK hilang setelah pull dari server', t1.found === true, JSON.stringify(t1));
  check('P0: nominal tetap utuh (7777)', Number(t1.amount) === 7777, `${t1.amount}`);

  /* 2) Tabungan lokal tanpa entri antrean → tidak hilang */
  const t2 = await evaluate(`
    const store = window.financeStore;
    store.saveInvestments([{ id: 'inv-lokal', name: 'Tabungan lokal', code: 'TL', category: 'Dana Darurat', buyPrice: 500000, currentPrice: 500000, units: 1, unitMultiplier: 1, unitName: 'unit', dateBought: store.todayLocalIso_(), notes: '' }]);
    await window.app.syncFromSpreadsheet();
    await store.syncInvestmentsFromApi_();
    const list = store.getInvestments();
    return { count: list.length, found: list.some(i => i.name === 'Tabungan lokal') };
  `);
  check('P0: tabungan lokal tanpa antrean TIDAK hilang setelah pull', t2.found === true, JSON.stringify(t2));

  /* 3) Baris yang MEMANG dihapus (pending void) tetap tidak muncul kembali */
  const t3 = await evaluate(`
    const store = window.financeStore;
    localStorage.removeItem('cf.syncRetired.v1');
    store.saveTransactions([{ id: 'server-1', type: 'expense', title: 'Akan dihapus', amount: 100, category: 'Konsumsi', date: store.todayLocalIso_(), wallet: 'Tunai', note: '' }]);
    store.enqueueSync('transaction', 'void', { id: 'server-1' });
    window.CashflowApi.get = async (action, params) => (action === 'listCategories' ? { items: [{ categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' }] } : { items: [{ id: 'server-1', transactionId: 'server-1', type: 'expense', title: 'Akan dihapus', amountMinor: 100, categoryId: 'cat-konsumsi', transactionDate: store.todayLocalIso_(), status: 'active', version: 1 }] });
    await window.app.syncFromSpreadsheet();
    const list = store.getTransactions();
    return { muncul: list.filter(t => t.id === 'server-1').length };
  `);
  check('P0: baris yang menunggu void TIDAK dihidupkan kembali oleh pull', t3.muncul === 0, JSON.stringify(t3));

  /* 4) Kegagalan penyimpanan dilaporkan (tidak ada klaim sukses palsu) */
  const t4 = await evaluate(`
    const store = window.financeStore;
    const realSet = localStorage.setItem.bind(localStorage);
    let failed = false;
    localStorage.setItem = function (key, value) { if (/transaction/i.test(key)) { failed = true; throw new Error('QuotaExceededError'); } return realSet(key, value); };
    store.saveTransactions([{ id: 'x', type: 'expense', title: 'Gagal simpan', amount: 1, category: 'Konsumsi', date: store.todayLocalIso_(), wallet: 'Tunai', note: '' }]);
    const err = store.lastStorageError;
    localStorage.setItem = realSet;
    return { failed: failed, lastStorageError: err };
  `);
  check('P0: kegagalan penyimpanan tercatat (lastStorageError) — bukan sukses palsu', t4.failed === true && String(t4.lastStorageError).length > 0, JSON.stringify(t4));
  check('tanpa exception JavaScript (selain kegagalan penyimpanan yang disengaja)', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi P0 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL P0 (integritas data): ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
