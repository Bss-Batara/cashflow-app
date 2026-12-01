/** Verifikasi Batch 12: indikator data lokal belum tersinkron (logika data nyata + responsif). */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9821;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b12-'));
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
const read = () => evaluate(`
  const box = document.getElementById('pending-sync-indicator');
  const cs = getComputedStyle(box);
  const r = box.getBoundingClientRect();
  const parent = box.parentElement.getBoundingClientRect();
  return {
    state: box.dataset.state,
    title: (box.querySelector('.pending-sync-title')||{}).textContent || '',
    count: (document.getElementById('pending-sync-count')||{}).textContent || '',
    label: (document.getElementById('pending-sync-label')||{}).textContent || '',
    hint: (document.getElementById('pending-sync-hint')||{}).textContent || '',
    queue: window.financeStore.getSyncQueue().length,
    boxWidth: Math.round(r.width), parentWidth: Math.round(parent.width),
    boxHeight: Math.round(r.height),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    iconVisible: !!box.querySelector('.pending-sync-icon svg'),
    clipped: r.right > window.innerWidth + 1 || r.left < -1
  };
`);

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  // API tiruan yang dapat dikendalikan (mempertahankan method asli seperti resolveCategoryId)
  await evaluate(`
    window.__failPost = false;
    window.__token = 'uji-token';
    const real = window.CashflowApi;
    const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
    Object.assign(stub, real, {
      enabled: () => true,
      getToken: () => window.__token,
      setToken: (t) => { window.__token = t || ''; },
      isAuthenticated: () => true,
      get: async (action) => {
        if (action === 'listCategories') {
          return { items: [
            { categoryId: 'cat-konsumsi', displayName: 'Konsumsi', type: 'expense' },
            { categoryId: 'cat-gaji', displayName: 'Gaji', type: 'income' }
          ] };
        }
        return { items: [] };
      },
      post: async (action, payload) => {
        if (window.__failPost) throw new Error('server menolak (uji)');
        // Meniru bentuk respons backend: entitas tersimpan dikembalikan.
        const id = (payload && (payload.transactionId || payload.id)) || 'srv-' + Date.now();
        return { transactionId: id, investmentId: id, status: 'active', version: 1 };
      }
    });
    window.CashflowApi = stub;
    window.financeStore.clearSyncQueue ? window.financeStore.clearSyncQueue() : null;
    window.financeStore.saveTransactions([]);
    window.app.navigateTo('settings');
    window.app.render();
    return true;
  `);
  await sleep(800);

  /* Pending = 0 */
  const zero = await read();
  check('pending = 0: kondisi bersih (kompak, judul tersinkron)', zero.queue === 0 && zero.state === 'clean' && /Semua Data Tersinkron/i.test(zero.title), JSON.stringify({ state: zero.state, title: zero.title, count: zero.count }));
  check('pending = 0: teks pendukung kondisi bersih', /Tidak ada perubahan lokal yang tertunda/.test(zero.hint), zero.hint);

  /* Pending = 1 (operasi gagal → tetap di antrean) */
  const one = await evaluate(`
    window.__failPost = true;
    window.financeStore.saveTransactions([{ id: 't1', type: 'expense', title: 'Uji pending 1', amount: 1000, category: 'Konsumsi', date: '2026-11-20', wallet: 'Tunai', note: '' }]);
    window.financeStore.enqueueSync('transaction', 'create', { id: 't1', type: 'expense', title: 'Uji pending 1', amount: 1000, category: 'Konsumsi', date: '2026-11-20', wallet: 'Tunai', note: '' });
    await window.app.processSyncQueue();
    window.app.updateSyncStatus();
    return true;
  `);
  await sleep(400);
  const oneR = await read();
  check('pending = 1: ditampilkan setelah operasi belum diakui server', oneR.queue === 1 && oneR.count === '1' && oneR.state === 'pending', JSON.stringify({ queue: oneR.queue, count: oneR.count, state: oneR.state }));
  check('pending = 1: teks & ikon sesuai', /data menunggu dikirim ke server/.test(oneR.label) && /Data akan dikirim otomatis saat koneksi tersedia\./.test(oneR.hint) && oneR.iconVisible === true, JSON.stringify({ label: oneR.label, icon: oneR.iconVisible }));
  check('gagal sinkron TIDAK menghapus hitungan pending', oneR.count === '1', `count=${oneR.count}`);

  /* Pending = 3 (tanpa penghitungan ganda) */
  await evaluate(`
    ['t2', 't3'].forEach((id, n) => {
      window.financeStore.saveTransactions([...window.financeStore.getTransactions(), { id: id, type: 'income', title: 'Uji pending ' + (n + 2), amount: 2000, category: 'Gaji', date: '2026-11-21', wallet: 'Bank', note: '' }]);
      window.financeStore.enqueueSync('transaction', 'create', { id: id, type: 'income', title: 'Uji pending ' + (n + 2), amount: 2000, category: 'Gaji', date: '2026-11-21', wallet: 'Bank', note: '' });
    });
    await window.app.processSyncQueue();
    window.app.updateSyncStatus();
    return true;
  `);
  await sleep(400);
  const three = await read();
  check('pending = 3: jumlah tepat (tanpa penghitungan ganda)', three.queue === 3 && three.count === '3', JSON.stringify({ queue: three.queue, count: three.count }));
  const dupCheck = await evaluate("return new Set(window.financeStore.getSyncQueue().map(i => i.id)).size === window.financeStore.getSyncQueue().length;");
  check('antrean tidak memiliki duplikat item (id unik)', dupCheck === true);

  /* Transaksi baru saat offline menambah hitungan (real-time) */
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const off = await evaluate(`
    window.financeStore.saveTransactions([...window.financeStore.getTransactions(), { id: 't4', type: 'expense', title: 'Offline 4', amount: 500, category: 'Konsumsi', date: '2026-11-22', wallet: 'Tunai', note: '' }]);
    window.financeStore.enqueueSync('transaction', 'create', { id: 't4', type: 'expense', title: 'Offline 4', amount: 500, category: 'Konsumsi', date: '2026-11-22', wallet: 'Tunai', note: '' });
    window.app.updateSyncStatus();
    await new Promise(r => setTimeout(r, 200));
    return true;
  `);
  await sleep(400);
  const offR = await read();
  check('offline: membuat transaksi menambah hitungan pending (real-time)', offR.count === '4' && offR.state === 'pending', JSON.stringify({ count: offR.count, queue: offR.queue }));
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  /* Sinkron sukses → hitungan turun/disappear */
  await evaluate(`
    window.__failPost = false;
    await window.app.processSyncQueue();
    window.app.updateSyncStatus();
    return true;
  `);
  await sleep(700);
  const okR = await read();
  check('setelah acknowledgement server: hitungan turun menjadi 0 (kondisi bersih)', okR.queue === 0 && okR.count === '0' && okR.state === 'clean', JSON.stringify({ queue: okR.queue, count: okR.count, state: okR.state }));

  /* Responsif */
  const desk = await read();
  check('desktop 1280: kotak ringkas (lebar mengikuti konten, lebih sempit dari kontainer) & tidak terpotong', desk.boxWidth < desk.parentWidth && desk.clipped === false, JSON.stringify({ box: desk.boxWidth, parent: desk.parentWidth }));
  check('desktop 1280: tanpa overflow', desk.overflow <= 1, `${desk.overflow}px`);
  for (const vp of [{ w: 390, h: 844 }, { w: 360, h: 640 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(450);
    await evaluate("window.app.navigateTo('settings'); return true;"); await sleep(400);
    const m = await read();
    check(`${vp.w}x${vp.h}: kotak muat, tidak terpotong, tanpa overflow`, m.clipped === false && m.overflow <= 1 && m.boxWidth <= vp.w, JSON.stringify({ box: m.boxWidth, overflow: m.overflow }));
    check(`${vp.w}x${vp.h}: tinggi ringkas & teks tetap terbaca`, m.boxHeight <= 140 && m.label.length > 10 && m.iconVisible === true, JSON.stringify({ h: m.boxHeight, label: m.label.slice(0, 30) }));
  }
  await setVp(1280, 900);

  /* Tidak ada regresi halaman Pengaturan */
  const settingsOk = await evaluate(`
    const v = document.getElementById('view-settings');
    return { active: v.classList.contains('active'), reload: !!document.querySelector('#view-settings button[onclick*="resetDemoData"]'), xlsx: !!document.querySelector('button[onclick*="cashflowXlsx"]'), password: !!document.getElementById('cf-pw-new') };
  `);
  check('halaman Pengaturan tidak mengalami regresi (tombol & form tetap ada)', settingsOk.active && settingsOk.reload && settingsOk.xlsx && settingsOk.password, JSON.stringify(settingsOk));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi Batch 12 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 12: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
