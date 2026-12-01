/** Verifikasi Batch 13: (1) antrean tidak macet setelah baris server dihapus manual; (2) UI desktop. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9841;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b13-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception'); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
const setVp = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 700 ? 2 : 1, mobile: w < 700 });

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  /* ---- server tiruan dengan model "baris dihapus manual" ---- */
  const setup = await evaluate(`
    window.__srv = { records: [], created: [], posts: [], failNetwork: false };
    window.__token = 'uji-token';
    const real = window.CashflowApi;
    const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
    Object.assign(stub, real, {
      enabled: () => true,
      getToken: () => window.__token,
      setToken: (t) => { window.__token = t || ''; },
      isAuthenticated: () => true,
      get: async (action) => {
        if (action === 'listCategories') return { items: [
          { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' },
          { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' } ] };
        return { items: window.__srv.records.filter(r => r.status === 'active') };
      },
      post: async (action, payload) => {
        window.__srv.posts.push({ action, payload });
        if (window.__srv.failNetwork) throw new Error('jaringan gagal');
        if (action === 'createTransaction') {
          const ref = payload.clientRef || '';
          if (ref) { const found = window.__srv.created.find(t => t.clientRef === ref); if (found) return found; }
          const row = { transactionId: 'srv-' + (window.__srv.created.length + 1), clientRef: ref, type: payload.type, title: payload.title, amountMinor: Number(payload.amountMinor) || 0, categoryId: payload.categoryId, transactionDate: payload.transactionDate, status: 'active', version: 1 };
          window.__srv.created.push(row); window.__srv.records.push(row); return row;
        }
        if (action === 'updateTransaction') {
          const row = window.__srv.records.find(r => r.transactionId === payload.transactionId);
          if (!row) throw new Error('Transaction not found.');   // baris dihapus manual dari Spreadsheet
          return { ...row, version: (row.version || 1) + 1 };
        }
        if (action === 'voidTransaction') {
          const row = window.__srv.records.find(r => r.transactionId === payload.transactionId);
          if (!row) throw new Error('Transaction not found.');
          row.status = 'void'; return row;
        }
        return { ok: true };
      }
    });
    window.CashflowApi = stub;
    window.financeStore.clearSyncQueue ? window.financeStore.clearSyncQueue() : null;
    localStorage.removeItem('cf.syncRetired.v1');
    window.financeStore.saveTransactions([]);
    return true;
  `);
  await sleep(600);

  /* ---- TES 1: update untuk baris yang sudah dihapus manual TIDAK memblokir item berikutnya ---- */
  const t1 = await evaluate(`
    const store = window.financeStore;
    // item bermasalah permanen: update untuk baris yang tidak ada lagi di server
    store.enqueueSync('transaction', 'update', { id: 'srv-hilang', type: 'expense', title: 'Update baris hilang', amount: 1000, category: 'Konsumsi', date: '2026-11-20', wallet: 'Tunai', note: '' });
    // item valid di belakangnya: create baru yang HARUS terkirim
    store.saveTransactions([{ id: 'lokal-1', type: 'expense', title: 'Transaksi baru valid', amount: 5000, category: 'Konsumsi', date: '2026-11-20', wallet: 'Tunai', note: '' }]);
    store.enqueueSync('transaction', 'create', { id: 'lokal-1', type: 'expense', title: 'Transaksi baru valid', amount: 5000, category: 'Konsumsi', date: '2026-11-20', wallet: 'Tunai', note: '' });
    const queueBefore = store.getSyncQueue().length;
    const res = await window.app.processSyncQueue();
    const queueAfter = store.getSyncQueue().length;
    const retired = JSON.parse(localStorage.getItem('cf.syncRetired.v1') || '[]');
    const posts = window.__srv.posts.map(p => p.action);
    return {
      queueBefore: queueBefore, queueAfter: queueAfter, processed: res.processed,
      updateAttempted: posts.includes('updateTransaction'),
      createSent: posts.includes('createTransaction'),
      createdOnServer: window.__srv.created.length,
      retiredCount: retired.length,
      retiredOp: retired[0] ? retired[0].op : '',
      retiredHasData: retired[0] ? !!retired[0].data && retired[0].data.id === 'srv-hilang' : false,
      lastSyncError: window.app.lastSyncError || '',
      localKept: store.getTransactions().length
    };
  `);
  check('TES1: update untuk baris yang dihapus manual TIDAK dibuang diam-diam (dipensiunkan, payload tersimpan)', t1.retiredCount === 1 && t1.retiredHasData === true, JSON.stringify({ retired: t1.retiredCount, op: t1.retiredOp }));
  check('TES1: item bermasalah TIDAK memblokir item berikutnya (create terkirim)', t1.createSent === true && t1.createdOnServer === 1, JSON.stringify({ sent: t1.createSent, onServer: t1.createdOnServer }));
  check('TES1: antrean tidak macet lagi (kosong setelah diproses)', t1.queueAfter === 0, `before=${t1.queueBefore} after=${t1.queueAfter}`);
  check('TES1: antrean tetap mengalir walau ada item moot (create terkirim & antrean bersih)', t1.createSent === true && t1.queueAfter === 0, JSON.stringify({ sent: t1.createSent, after: t1.queueAfter }));
  check('TES1: data lokal tidak hilang saat server menolak', t1.localKept >= 1, `lokal=${t1.localKept}`);

  /* ---- TES 2: error SEMENTARA mempertahankan item (tidak dipensiunkan) ---- */
  const t2 = await evaluate(`
    const store = window.financeStore;
    window.__srv.failNetwork = true;
    store.clearSyncQueue ? store.clearSyncQueue() : null;
    localStorage.removeItem('cf.syncRetired.v1');
    window.__srv.created.length = 0; window.__srv.records.length = 0;
    store.enqueueSync('transaction', 'create', { id: 'lokal-2', type: 'expense', title: 'Perlu retry', amount: 7000, category: 'Konsumsi', date: '2026-11-20', wallet: 'Tunai', note: '' });
    await window.app.processSyncQueue();
    const queueAfter = store.getSyncQueue().length;
    const retired = JSON.parse(localStorage.getItem('cf.syncRetired.v1') || '[]').length;
    return { queueAfter: queueAfter, retired: retired, lastSyncError: window.app.lastSyncError || '' };
  `);
  check('TES2: kegagalan sementara → item DIPERTAHANKAN untuk retry', t2.queueAfter === 1 && t2.retired === 0, JSON.stringify(t2));

  /* ---- TES 3: pemulihan koneksi → terkirim tepat sekali (tanpa duplikat) ---- */
  const t3 = await evaluate(`
    const store = window.financeStore;
    window.__srv.failNetwork = false;
    await window.app.processSyncQueue();
    await window.app.processSyncQueue(); // retry kedua tidak boleh menduplikasi
    return { queue: store.getSyncQueue().length, created: window.__srv.created.length, retired: JSON.parse(localStorage.getItem('cf.syncRetired.v1') || '[]').length };
  `);
  check('TES3: setelah koneksi pulih, item terkirim TEPAT SEKALI (idempoten)', t3.created === 1 && t3.queue === 0, JSON.stringify(t3));
  check('TES3: item yang berhasil tidak dipensiunkan', t3.retired === 0, `retired=${t3.retired}`);

  /* ---- TES 4: indikator pending tetap benar (regresi Batch 12) ---- */
  await evaluate("window.app.navigateTo('settings'); window.app.updateSyncStatus(); return true;");
  await sleep(600);
  const ind = await evaluate(`
    const box = document.getElementById('pending-sync-indicator');
    return { state: box.dataset.state, count: (document.getElementById('pending-sync-count')||{}).textContent, title: (box.querySelector('.pending-sync-title')||{}).textContent };
  `);
  check('TES4: indikator pending kembali ke kondisi bersih setelah antrean kosong', ind.state === 'clean' && ind.count === '0', JSON.stringify(ind));

  /* ---- TES 5: UI DESKTOP — indikator DI BAWAH tombol & ringkas ---- */
  for (const vp of [{ w: 1280, h: 900 }, { w: 1660, h: 900 }]) {
    await setVp(vp.w, vp.h); await sleep(450);
    await evaluate("window.app.navigateTo('settings'); return true;"); await sleep(400);
    const d = await evaluate(`
      const btn = [...document.querySelectorAll('#view-settings button')].find(b => /Muat Ulang dari Server/.test(b.textContent));
      const box = document.getElementById('pending-sync-indicator');
      const br = btn.getBoundingClientRect(); const xr = box.getBoundingClientRect();
      const parent = box.parentElement.getBoundingClientRect();
      return {
        below: xr.top >= br.bottom - 2,
        beside: Math.abs(xr.top - br.top) < br.height / 2,
        boxWidth: Math.round(xr.width), parentWidth: Math.round(parent.width), boxHeight: Math.round(xr.height),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        clipped: xr.right > window.innerWidth + 1 || xr.left < -1,
        sameLeft: Math.abs(xr.left - br.left) < 24
      };
    `);
    check(`ISSUE1 ${vp.w}x${vp.h}: indikator berada DI BAWAH tombol (bukan di samping)`, d.below === true && d.beside === false, JSON.stringify({ below: d.below, beside: d.beside }));
    check(`ISSUE1 ${vp.w}x${vp.h}: kotak ringkas (lebar < kontainer) & tidak terpotong/overflow`, d.boxWidth < d.parentWidth && d.clipped === false && d.overflow <= 1, JSON.stringify({ box: d.boxWidth, parent: d.parentWidth }));
    check(`ISSUE1 ${vp.w}x${vp.h}: tata letak sejajar kolom (kiri sama dengan tombol)`, d.sameLeft === true, JSON.stringify({ left: d.sameLeft }));
  }

  /* ---- TES 6: ANDROID tidak berubah ---- */
  for (const vp of [{ w: 390, h: 844 }, { w: 360, h: 640 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(450);
    await evaluate("window.app.navigateTo('settings'); return true;"); await sleep(400);
    const m = await evaluate(`
      const btn = [...document.querySelectorAll('#view-settings button')].find(b => /Muat Ulang dari Server/.test(b.textContent));
      const box = document.getElementById('pending-sync-indicator');
      const br = btn.getBoundingClientRect(); const xr = box.getBoundingClientRect();
      return {
        below: xr.top >= br.bottom - 2,
        width: Math.round(xr.width), viewport: window.innerWidth,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        clipped: xr.right > window.innerWidth + 1,
        height: Math.round(xr.height),
        title: (box.querySelector('.pending-sync-title')||{}).textContent || ''
      };
    `);
    check(`ANDROID ${vp.w}x${vp.h}: tetap di bawah tombol, tanpa overflow/terpotong`, m.below === true && m.overflow <= 1 && m.clipped === false && m.width <= m.viewport, JSON.stringify({ w: m.width, vp: m.viewport, overflow: m.overflow }));
    check(`ANDROID ${vp.w}x${vp.h}: kotak tetap proporsional & teks utuh`, m.height <= 150 && m.title.length > 5, JSON.stringify({ h: m.height, title: m.title }));
  }
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi Batch 13 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 13: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
