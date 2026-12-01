/**
 * BATCH 9 — UJI SINKRONISASI DUA PERANGKAT (nyata, dua profil browser berbeda).
 *
 * - Menjalankan server tiruan kontrak Cashflow (in-memory; TIDAK menyentuh data produksi).
 * - Dua klien Chrome dengan profil BERBEDA (A: laptop 1280, B: ponsel 390) memakai akun
 *   dan server yang SAMA.
 * - Menguji: create lintas perangkat, edit, delete (void) + tidak muncul kembali setelah
 *   refresh/pull, offline queue + retry tanpa duplikat.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_DIR = 'D:/2026/24_CLOUDE/7_Cashflow-app';
const MOCK_PORT = 9911;
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- server tiruan (kontrak Cashflow) ---------------- */
const db = { transactions: [], investments: [], seq: 0 };
const nowIso = () => new Date().toISOString();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
  if (url.pathname === '/exec' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let payload = {};
      try { payload = JSON.parse(body || '{}'); } catch { payload = {}; }
      const action = payload.action;
      const ok = (data) => { res.writeHead(200, { 'Content-Type': 'text/plain;charset=utf-8' }); res.end(JSON.stringify({ ok: true, data })); };
      const fail = (code, message) => { res.writeHead(200, { 'Content-Type': 'text/plain;charset=utf-8' }); res.end(JSON.stringify({ ok: false, error: { code, message } })); };
      if (!payload.token) return fail('AUTHORIZATION_FAILED', 'Access denied');
      switch (action) {
        case 'health': return ok({ service: 'mock', schemaVersion: '1.0.0' });
        case 'listCategories': return ok({ items: [{ categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' }, { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' }], count: 2 });
        case 'listTransactions': {
          const items = db.transactions.filter(t => (payload.includeVoided ? true : t.status === 'active'));
          return ok({ items, count: items.length });
        }
        case 'listInvestments': {
          const items = db.investments.filter(i => (payload.includeVoided ? true : i.status === 'active'));
          return ok({ items, count: items.length });
        }
        case 'createTransaction': {
          const ref = payload.clientRef || '';
          // Idempotensi: client_ref yang sama tidak membuat baris baru (meniru backend).
          if (ref) { const found = db.transactions.find(t => t.clientRef === ref); if (found) return ok(found); }
          db.seq += 1;
          const row = {
            transactionId: `srv-${db.seq}`, clientRef: ref, type: payload.type, title: payload.title,
            amountMinor: Number(payload.amountMinor) || 0, categoryId: payload.categoryId,
            transactionDate: payload.transactionDate, wallet: payload.wallet || '', note: payload.note || '',
            status: 'active', version: 1, createdAt: nowIso()
          };
          db.transactions.unshift(row); return ok(row);
        }
        case 'updateTransaction': {
          const row = db.transactions.find(t => t.transactionId === payload.transactionId);
          if (!row) return fail('NOT_FOUND', 'Transaksi tidak ditemukan');
          if (row.status === 'void') return fail('VALIDATION', 'Voided transactions cannot be updated');
          Object.assign(row, {
            type: payload.type ?? row.type, title: payload.title ?? row.title,
            amountMinor: payload.amountMinor !== undefined ? Number(payload.amountMinor) : row.amountMinor,
            categoryId: payload.categoryId ?? row.categoryId, transactionDate: payload.transactionDate ?? row.transactionDate,
            wallet: payload.wallet ?? row.wallet, note: payload.note ?? row.note, version: row.version + 1
          });
          return ok(row);
        }
        case 'voidTransaction': {
          const row = db.transactions.find(t => t.transactionId === payload.transactionId);
          if (!row) return fail('NOT_FOUND', 'Transaksi tidak ditemukan');
          if (row.status === 'void') return ok(row);
          if (payload.expectedVersion !== undefined && Number(payload.expectedVersion) !== row.version) {
            return fail('VERSION_CONFLICT', 'version conflict');
          }
          row.status = 'void'; row.version += 1; return ok(row);
        }
        case 'voidInvestment': {
          const row = db.investments.find(i => i.investmentId === payload.investmentId);
          if (!row) return fail('NOT_FOUND', 'Tabungan tidak ditemukan');
          if (row.status === 'void') return ok(row);
          row.status = 'void'; row.version += 1; return ok(row);
        }
        default: return fail('BAD_REQUEST', `Unsupported action: ${action}`);
      }
    });
    return;
  }
  // static
  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.join(APP_DIR, rel);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(MOCK_PORT, '127.0.0.1', r));
console.log(`server tiruan: http://127.0.0.1:${MOCK_PORT} (in-memory, bukan data produksi)`);

/* ---------------- klien browser ---------------- */
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
async function launchClient(label, port, width, height) {
  const profile = mkdtempSync(path.join(tmpdir(), `cf-dev-${label}-`));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', `--window-size=${width},${height}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let page = null;
  for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 1; const pending = new Map(); const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception');
  });
  const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
  const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width < 700 ? 2 : 1, mobile: width < 700 });
  await send('Page.navigate', { url: `http://127.0.0.1:${MOCK_PORT}/` });
  // Stub CashflowApi → server tiruan (tanpa menyentuh endpoint produksi).
  for (let i = 0; i < 40; i += 1) {
    const ready = await evaluate('return !!(window.financeStore && window.app);').catch(() => false);
    if (ready) break; await sleep(250);
  }
  await evaluate(`
    window.__token = 'uji-token';
    const call = async (action, payload) => {
      const res = await fetch('http://127.0.0.1:${MOCK_PORT}/exec', {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token: window.__token, ...payload })
      });
      const body = await res.json();
      if (!body.ok) throw new Error((body.error && body.error.message) || 'gagal');
      return body.data;
    };
    const real = window.CashflowApi;
    const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
    Object.assign(stub, real, {
      enabled: () => true,
      getToken: () => window.__token,
      setToken: (t) => { window.__token = t || ''; },
      isAuthenticated: () => true,
      get: (action, params) => call(action, params || {}),
      post: (action, payload) => call(action, payload || {})
    });
    window.CashflowApi = stub;
    return true;
  `);
  return { label, chrome, profile, send, evaluate, errors };
}

const A = await launchClient('A-laptop', 9741, 1280, 900);
const B = await launchClient('B-phone', 9742, 390, 844);
check('dua klien terpisah siap (A laptop 1280, B ponsel 390)', Boolean(A && B));

const pull = (c) => c.evaluate("await window.app.syncFromSpreadsheet(); return window.financeStore.getTransactions().map(t => ({ id: t.id, title: t.title, amount: t.amount, date: t.date }));");
const addTx = (c, id, title, amount, type = 'expense') => c.evaluate(`
  window.financeStore.saveTransactions([...window.financeStore.getTransactions(), {
    id: '${id}', type: '${type}', title: '${title}', amount: ${amount}, category: '${type === 'income' ? 'Gaji' : 'Konsumsi'}',
    date: '2026-11-20', wallet: 'Tunai', note: ''
  }]);
  window.financeStore.enqueueSync('transaction', 'create', {
    id: '${id}', type: '${type}', title: '${title}', amount: ${amount},
    category: '${type === 'income' ? 'Gaji' : 'Konsumsi'}', date: '2026-11-20', wallet: 'Tunai', note: ''
  });
  await window.app.processSyncQueue();
  return true;
`);

try {
  /* 1) A membuat transaksi → B harus menerimanya dari server */
  await addTx(A, 'A1', 'Belanja dari laptop', 111000);
  await sleep(500);
  const serverAfterA = db.transactions.filter(t => t.status === 'active').map(t => t.title);
  const listB = await pull(B);
  check('A membuat transaksi → tersimpan di server', serverAfterA.includes('Belanja dari laptop'), JSON.stringify(serverAfterA));
  check('A membuat transaksi → B melihat data yang sama (cross-device pull)', listB.some(t => t.title === 'Belanja dari laptop'), JSON.stringify(listB.map(t => t.title)));

  /* 2) B (ponsel) membuat transaksi → A menerimanya */
  await addTx(B, 'B1', 'Pemasukan dari ponsel', 222000, 'income');
  await sleep(500);
  const listA = await pull(A);
  check('B (ponsel) membuat transaksi → A (laptop) melihat data yang sama', listA.some(t => t.title === 'Pemasukan dari ponsel'), JSON.stringify(listA.map(t => t.title)));
  check('tidak ada duplikat di server setelah kedua perangkat menulis', db.transactions.filter(t => t.status === 'active').length === 2, `server aktif=${db.transactions.filter(t => t.status === 'active').length}`);

  /* 3) B menghapus transaksi milik A → server void → A tidak melihatnya lagi */
  const delId = listB.find(t => t.title === 'Belanja dari laptop').id;
  const delResult = await B.evaluate(`
    const confirmBak = window.confirm; window.confirm = () => true;
    await window.app.deleteTransaction('${delId}');
    window.confirm = confirmBak;
    return { queue: window.financeStore.getSyncQueue().filter(e => e.op === 'void').length, local: window.financeStore.getTransactions().filter(t => t.id === '${delId}').length };
  `);
  check('B: delete terkirim & antrean bersih (acknowledged server)', delResult.queue === 0, JSON.stringify(delResult));
  check('B: record hilang dari state lokal', delResult.local === 0, `local=${delResult.local}`);
  const serverVoided = db.transactions.find(t => t.transactionId === delId);
  check('server menandai record sebagai void (sumber kebenaran)', serverVoided && serverVoided.status === 'void', JSON.stringify(serverVoided && serverVoided.status));

  const listAAfter = await pull(A);
  check('A menarik ulang → record yang dihapus TIDAK muncul kembali', !listAAfter.some(t => t.title === 'Belanja dari laptop'), JSON.stringify(listAAfter.map(t => t.title)));

  /* 4) Reload kedua perangkat → record tetap terhapus (tidak resurrect) */
  await A.send('Page.reload'); await B.send('Page.reload');
  await sleep(2500);
  for (const c of [A, B]) {
    await c.evaluate(`
      window.__token = 'uji-token';
      const call = async (action, payload) => {
        const res = await fetch('http://127.0.0.1:${MOCK_PORT}/exec', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, token: window.__token, ...payload }) });
        const body = await res.json(); if (!body.ok) throw new Error((body.error && body.error.message) || 'gagal'); return body.data;
      };
      const real = window.CashflowApi;
      const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
      Object.assign(stub, real, {
        enabled: () => true,
        getToken: () => window.__token,
        setToken: (t) => { window.__token = t || ''; },
        isAuthenticated: () => true,
        get: (action, params) => call(action, params || {}),
        post: (action, payload) => call(action, payload || {})
      });
      window.CashflowApi = stub;
      return true;
    `);
  }
  const afterReloadA = await pull(A);
  const afterReloadB = await pull(B);
  check('setelah REFRESH kedua perangkat: record terhapus tetap terhapus (A)', !afterReloadA.some(t => t.title === 'Belanja dari laptop'), JSON.stringify(afterReloadA.map(t => t.title)));
  check('setelah REFRESH kedua perangkat: record terhapus tetap terhapus (B)', !afterReloadB.some(t => t.title === 'Belanja dari laptop'), JSON.stringify(afterReloadB.map(t => t.title)));
  check('kedua perangkat menampilkan data IDENTIK setelah refresh', JSON.stringify(afterReloadA.map(t => t.title).sort()) === JSON.stringify(afterReloadB.map(t => t.title).sort()), `A=${JSON.stringify(afterReloadA.map(t => t.title))} B=${JSON.stringify(afterReloadB.map(t => t.title))}`);

  /* 5) Offline: B membuat transaksi saat offline → antre → online → terkirim tepat sekali */
  await B.send('Network.enable');
  await B.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const offlineRes = await B.evaluate(`
    window.financeStore.saveTransactions([...window.financeStore.getTransactions(), {
      id: 'B2', type: 'expense', title: 'Dibuat saat offline', amount: 333000, category: 'Konsumsi', date: '2026-11-21', wallet: 'Tunai', note: ''
    }]);
    window.financeStore.enqueueSync('transaction', 'create', { id: 'B2', type: 'expense', title: 'Dibuat saat offline', amount: 333000, category: 'Konsumsi', date: '2026-11-21', wallet: 'Tunai', note: '' });
    const r = await window.app.processSyncQueue();
    return { queue: window.financeStore.getSyncQueue().length, processed: r.processed };
  `);
  check('offline: operasi TIDAK hilang, tetap di antrean', offlineRes.queue >= 1, JSON.stringify(offlineRes));
  await B.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await B.evaluate("await window.app.processSyncQueue(); return true;");
  await sleep(400);
  await B.evaluate("await window.app.processSyncQueue(); return true;"); // retry: tidak boleh duplikat
  await sleep(300);
  const offlineOnServer = db.transactions.filter(t => t.title === 'Dibuat saat offline' && t.status === 'active');
  check('online kembali: transaksi offline terkirim tepat SEKALI (tidak duplikat)', offlineOnServer.length === 1, `jumlah=${offlineOnServer.length}`);
  const finalA = await pull(A);
  check('A melihat transaksi yang dibuat B saat offline', finalA.some(t => t.title === 'Dibuat saat offline'), JSON.stringify(finalA.map(t => t.title)));

  check('tanpa exception JavaScript di kedua klien', A.errors.length === 0 && B.errors.length === 0, [...A.errors, ...B.errors].slice(0, 2).join(' | '));
} catch (error) {
  check('uji dua perangkat berjalan', false, error.message);
} finally {
  for (const c of [A, B]) { try { c.chrome.kill(); } catch { /* sudah mati */ } }
  server.close();
  await sleep(300);
  // Profil Chrome bisa masih terkunci sesaat setelah proses dimatikan → jangan gagalkan uji.
  for (const c of [A, B]) { try { rmSync(c.profile, { recursive: true, force: true }); } catch { /* diabaikan */ } }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL UJI DUA PERANGKAT: ${passed}/${results.length} lulus ===`);
console.log('status server tiruan akhir:', JSON.stringify({ transactions: db.transactions.map(t => `${t.title}:${t.status}`) }));
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
