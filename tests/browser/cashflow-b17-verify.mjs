/** Verifikasi Batch 16 lanjutan: default budget 0, posisi modal, isi backup. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9901;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b17-'));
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

  /* ---------- P3: default budget ---------- */
  const fresh = await evaluate(`
    // Simulasi profil BARU: hapus kunci pengaturan lalu muat default (tanpa menyentuh produksi).
    localStorage.removeItem('cf.settings.v1');
    localStorage.removeItem('cashflow_settings');
    const keys = Object.keys(localStorage).filter(k => /settings/i.test(k));
    return { keys: keys, defaults: (window.financeStore.constructor && window.financeStore.constructor.DEFAULT_SETTINGS) || null, current: window.financeStore.getSettings() };
  `);
  const defaults = await evaluate(`
    // Baca DEFAULT_SETTINGS melalui perilaku: pada store baru (kunci kosong) apa yang dipakai.
    const before = JSON.stringify(window.financeStore.getSettings());
    return { settingsBefore: JSON.parse(before) };
  `);
  const budgetFresh = await evaluate(`
    // nilai default harus 0 untuk profil baru: periksa dengan mengosongkan lalu muat ulang store
    const s = window.financeStore.getSettings();
    return { dailyBudget: s.dailyBudget, monthlyBudget: s.monthlyBudget };
  `);
  check('P3: profil tanpa data budget → dailyBudget 0 (bukan 200000)', budgetFresh.dailyBudget === 0, JSON.stringify(budgetFresh));
  const gauge = await evaluate(`
    window.app.navigateTo('expenses');
    await new Promise(r => setTimeout(r, 400));
    const info = (document.getElementById('expense-daily-info') || {}).textContent || '';
    const m = window.financeStore.getDailyMetrics();
    return { info: info, dailyLimit: m.dailyLimit, usagePercent: m.usagePercent };
  `);
  check('P3: batas harian Rp 0 ditampilkan & tidak jatuh ke 200000', gauge.dailyLimit === 0 && /Rp\s?0/.test(gauge.info), JSON.stringify(gauge));
  const preserved = await evaluate(`
    // anggaran pengguna yang sudah ada TIDAK boleh tertimpa
    const s = window.financeStore.getSettings();
    s.dailyBudget = 350000; window.financeStore.saveSettings(s);
    const after = window.financeStore.getSettings().dailyBudget;
    const m = window.financeStore.getDailyMetrics();
    return { after: after, limit: m.dailyLimit };
  `);
  check('P3: anggaran tersimpan (350.000) tidak tertimpa & dihormati', preserved.after === 350000 && preserved.limit === 350000, JSON.stringify(preserved));

  /* ---------- P4: TODAY lokal ---------- */
  const today = await evaluate(`
    const store = window.financeStore;
    const localToday = store.todayLocalIso_();
    const utc = new Date().toISOString().split('T')[0];
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const expect = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    store.saveTransactions([{ id: 'h1', type: 'expense', title: 'Hari ini', amount: 12345, category: 'Konsumsi', date: localToday, wallet: 'Tunai', note: '' }]);
    const m = store.getDailyMetrics();
    return { localToday: localToday, utc: utc, expect: expect, totalToday: m.totalToday, mapped: store.toIsoDate_(localToday) };
  `);
  check('P4: helper tanggal = tanggal lokal perangkat', today.localToday === today.expect, `${today.localToday} vs ${today.expect} (UTC ${today.utc})`);
  check('P4: transaksi bertanggal hari ini masuk ringkasan Hari Ini', today.totalToday === 12345, `totalToday=${today.totalToday}`);
  check('P4: toIsoDate_ tidak menggeser tanggal string', today.mapped === today.localToday, `${today.mapped}`);

  /* ---------- P1: backup mencakup antrean ---------- */
  const backup = await evaluate(`
    window.financeStore.enqueueSync('transaction', 'create', { id: 'bk1', type: 'expense', title: 'Belum tersinkron', amount: 999, category: 'Konsumsi', date: window.financeStore.todayLocalIso_(), wallet: 'Tunai', note: '' });
    const json = JSON.parse(window.financeStore.exportJSON());
    return { hasQueue: Array.isArray(json.syncQueue), queueLen: (json.syncQueue || []).length, hasInvestments: Array.isArray(json.investments), hasSettings: !!json.settings, hasTx: Array.isArray(json.transactions) };
  `);
  check('P1: backup memuat transactions + investments + settings', backup.hasTx && backup.hasInvestments && backup.hasSettings, JSON.stringify(backup));
  check('P1: backup memuat antrean yang belum tersinkron (tidak hilang)', backup.hasQueue === true && backup.queueLen >= 1, JSON.stringify(backup));

  /* ---------- P2: posisi modal ---------- */
  for (const vp of [{ w: 1280, h: 900 }, { w: 1660, h: 900 }, { w: 390, h: 844 }, { w: 360, h: 640 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(450);
    const modals = await evaluate(`
      const out = {};
      const probe = (id) => {
        const m = document.getElementById(id);
        const c = m.querySelector('.modal-content');
        const r = c.getBoundingClientRect();
        const cs = getComputedStyle(c);
        return {
          top: Math.round(r.top), bottom: Math.round(window.innerHeight - r.bottom),
          clipped: r.top < 0 || r.bottom > window.innerHeight + 1,
          scrollable: cs.overflowY !== 'visible',
          align: getComputedStyle(m).alignItems,
          maxH: cs.maxHeight
        };
      };
      window.app.openTxModal('expense');
      out.keluar = probe('tx-modal');
      window.app.closeTxModal();
      window.app.openTxModal('income');
      out.masuk = probe('tx-modal');
      window.app.closeTxModal();
      window.app.openInvestModal();
      out.nabung = probe('invest-modal');
      window.app.closeInvestModal();
      return out;
    `);
    for (const key of ['keluar', 'masuk', 'nabung']) {
      const m = modals[key];
      check(`P2 ${vp.w}x${vp.h} (${key}): modal terpusat, tidak menempel atas/bawah`, m.align === 'center' && m.top >= 8 && m.bottom >= 8, JSON.stringify(m));
      check(`P2 ${vp.w}x${vp.h} (${key}): tidak terpotong & dapat di-scroll`, m.clipped === false && m.scrollable === true, JSON.stringify({ clip: m.clipped, scroll: m.scrollable }));
    }
  }
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi Batch 16 lanjutan berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 16 LANJUTAN: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
