/** Verifikasi Batch 16: jarak dot Android, default tanggal lokal, siklus hidup data (mock). */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9881;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b16-'));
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

/* pemasangan API tiruan (dipakai ulang setelah reload) */
const stubJs = `
  window.__srv = window.__srv || { records: [], created: [], posts: [], failNetwork: false };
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
      return { ok: true };
    }
  });
  window.CashflowApi = stub;
`;

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);
  await evaluate(stubJs + 'return true;');

  /* ---------- ANDROID: jarak dot ---------- */
  for (const vp of [{ w: 360, h: 640 }, { w: 390, h: 844 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(450);
    const m = await evaluate(`
      document.body.classList.add('cf-authed');
      window.app.navigateTo('settings');
      const row = document.querySelector('.cf-sync-row');
      const dot = row.querySelector('.sync-status');
      const btn = row.querySelector('button');
      const dr = dot.getBoundingClientRect(); const br = btn.getBoundingClientRect();
      return {
        gap: Math.round(br.left - dr.right),
        rowGap: getComputedStyle(row).gap || getComputedStyle(row).columnGap,
        alignedY: Math.abs((dr.top + dr.height / 2) - (br.top + br.height / 2)),
        dotVisible: getComputedStyle(dot).display !== 'none' && dr.width > 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    `);
    check(`ANDROID ${vp.w}: jarak dot-tombol wajar (6-12px)`, m.gap >= 6 && m.gap <= 12, `${m.gap}px (rowGap=${m.rowGap})`);
    check(`ANDROID ${vp.w}: dot & tombol sejajar vertikal`, m.alignedY <= 2, `${m.alignedY.toFixed(1)}px`);
    check(`ANDROID ${vp.w}: tanpa overflow`, m.overflow <= 1, `${m.overflow}px`);
  }

  /* ---------- DESKTOP: tidak berubah ---------- */
  for (const vp of [{ w: 1280, h: 900 }, { w: 1660, h: 900 }]) {
    await setVp(vp.w, vp.h); await sleep(450);
    const d = await evaluate(`
      document.body.classList.add('cf-authed');
      window.app.navigateTo('settings');
      const block = document.getElementById('pending-sync-indicator').parentElement;
      const row = block.querySelector('.cf-sync-row');
      const dot = row.querySelector('.sync-status'); const btn = row.querySelector('button');
      const ind = document.getElementById('pending-sync-indicator');
      const dr = dot.getBoundingClientRect(); const br = btn.getBoundingClientRect();
      const rr = row.getBoundingClientRect(); const ir = ind.getBoundingClientRect(); const pr = block.getBoundingClientRect();
      return { gap: Math.round(br.left - dr.right), rowGap: getComputedStyle(row).columnGap, dotLeft: dr.right <= br.left + 1,
        alignedY: Math.abs((dr.top + dr.height / 2) - (br.top + br.height / 2)),
        below: ir.top >= rr.bottom - 1, compact: Math.round(ir.width) < Math.round(pr.width),
        overflow: document.documentElement.scrollWidth - window.innerWidth };
    `);
    check(`DESKTOP ${vp.w}: tata letak tidak berubah (dot kiri, gap 8px, sejajar)`, d.dotLeft === true && d.gap === 8 && d.alignedY <= 2, JSON.stringify({ gap: d.gap, rowGap: d.rowGap, y: d.alignedY.toFixed(1) }));
    check(`DESKTOP ${vp.w}: indikator tetap di bawah & ringkas, tanpa overflow`, d.below === true && d.compact === true && d.overflow <= 1, JSON.stringify({ below: d.below, compact: d.compact }));
  }

  /* ---------- DEFAULT TANGGAL LOKAL ---------- */
  await setVp(1280, 900); await sleep(300);
  const dates = await evaluate(`
    const localToday = (() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
    const utcToday = new Date().toISOString().split('T')[0];
    // transaksi baru
    window.app.openTxModal('expense');
    const txNew = document.getElementById('tx-input-date').value;
    // "reset": ubah ke tanggal lama, tutup, buka lagi → harus kembali HARI INI
    document.getElementById('tx-input-date').value = '2020-01-01';
    window.app.closeTxModal();
    window.app.openTxModal('expense');
    const txReset = document.getElementById('tx-input-date').value;
    window.app.closeTxModal();
    // edit record lama → tanggal record dipertahankan
    window.app.openTxModal('expense', { id: 'lama', type: 'expense', title: 'Lama', amount: 1000, category: 'Konsumsi', date: '2020-01-02', wallet: 'Tunai', note: '' });
    const txEdit = document.getElementById('tx-input-date').value;
    window.app.closeTxModal();
    // tabungan baru
    window.app.openInvestModal();
    const invNew = document.getElementById('invest-input-date').value;
    window.app.closeInvestModal();
    return { localToday: localToday, utcToday: utcToday, txNew: txNew, txReset: txReset, txEdit: txEdit, invNew: invNew, helper: window.app.todayLocalIso_() };
  `);
  check('TANGGAL: transaksi baru memakai tanggal LOKAL hari ini', dates.txNew === dates.localToday, `${dates.txNew} vs lokal ${dates.localToday} (UTC ${dates.utcToday})`);
  check('TANGGAL: helper aplikasi = tanggal lokal', dates.helper === dates.localToday, `${dates.helper}`);
  check('TANGGAL: reset form baru mengembalikan HARI INI (bukan nilai basi)', dates.txReset === dates.localToday, `${dates.txReset}`);
  check('TANGGAL: edit mempertahankan tanggal asli record', dates.txEdit === '2020-01-02', dates.txEdit);
  check('TANGGAL: form tabungan baru memakai tanggal lokal hari ini', dates.invNew === dates.localToday, `${dates.invNew}`);

  /* ---------- SIKLUS HIDUP DATA (mock) ---------- */
  const life = await evaluate(`
    const store = window.financeStore;
    store.clearSyncQueue ? store.clearSyncQueue() : null;
    window.__srv.failNetwork = true;
    const item = { id: 'off-1', type: 'expense', title: 'Dibuat offline', amount: 4321, category: 'Konsumsi', date: window.app.todayLocalIso_(), wallet: 'Tunai', note: 'uji' };
    store.saveTransactions([item]);
    store.enqueueSync('transaction', 'create', item);
    await window.app.processSyncQueue();
    const before = { queue: store.getSyncQueue().length, local: store.getTransactions().length, keys: Object.keys(localStorage).filter(k => k.indexOf('cf.') === 0).length };
    // simpan ke localStorage lalu muat ulang halaman (uji persistensi)
    store.saveTransactions(store.getTransactions());
    return before;
  `);
  check('DATA: dibuat saat offline → item masuk antrean & data lokal tersimpan', life.queue === 1 && life.local >= 1, JSON.stringify(life));
  await send('Page.reload');
  await sleep(2500);
  await evaluate(stubJs + 'return true;');
  const afterReload = await evaluate(`
    const store = window.financeStore;
    return { queue: store.getSyncQueue().length, local: store.getTransactions().filter(t => t.title === 'Dibuat offline').length, amount: (store.getTransactions().find(t => t.title === 'Dibuat offline') || {}).amount };
  `);
  check('DATA: setelah aplikasi ditutup/dibuka, data lokal & antrean tetap ada', afterReload.queue === 1 && afterReload.local === 1, JSON.stringify(afterReload));
  check('DATA: nominal tidak berubah setelah reload', Number(afterReload.amount) === 4321, `${afterReload.amount}`);
  const recover = await evaluate(`
    window.__srv.failNetwork = false;
    await window.app.processSyncQueue();
    await window.app.processSyncQueue(); // retry kedua tidak boleh menduplikasi
    const t = window.financeStore.getTransactions().find(x => x.title === 'Dibuat offline');
    return { queue: window.financeStore.getSyncQueue().length, created: window.__srv.created.length, onServerDate: window.__srv.created[0] ? window.__srv.created[0].transactionDate : null, localDate: t ? t.date : null, localKept: window.financeStore.getTransactions().length };
  `);
  check('DATA: koneksi pulih → terkirim TEPAT SEKALI (tanpa duplikat)', recover.created === 1 && recover.queue === 0, JSON.stringify(recover));
  check('DATA: tanggal terkirim sesuai tanggal lokal record', recover.onServerDate === recover.localDate, `server=${recover.onServerDate} lokal=${recover.localDate}`);
  check('DATA: data lokal tetap ada setelah sinkron sukses', recover.localKept >= 1, `lokal=${recover.localKept}`);
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi Batch 16 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 16: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
