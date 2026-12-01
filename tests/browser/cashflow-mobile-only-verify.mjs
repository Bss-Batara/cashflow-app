/** Uji MOBILE (360/390/414): tombol Edit/Hapus penuh & bisa ditekan; angka dasbor &
 *  batas belanja akurat; label "Histori Pemasukan". Plus cek desktop tidak terpengaruh. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9841;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-mobonly-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
const setVp = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile: mobile });
try {
  await send('Page.enable'); await send('Runtime.enable');
  await setVp(390, 844, true);
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => {});
  await evaluate(`
    const store = window.financeStore;
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    store.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Belanja Pasar', amount: 150000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Bensin', amount: 90000, category: 'Transport', date: today, wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji', amount: 1000000, category: 'Gaji', date: today, wallet: 'Bank', note: '' }
    ]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset();
    // batas belanja Rp 0 (profil baru) -> harus tetap 0, tidak berubah jadi 200.000
    const s = store.getSettings(); s.dailyBudget = 0; s.monthlyBudget = 0; store.saveSettings(s);
    return true;
  `);
  for (const vp of [{ w: 360, h: 640 }, { w: 390, h: 844 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h, true); await sleep(450);
    const r = await evaluate(`
      const store = window.financeStore;
      window.app.navigateTo('expenses'); window.app.render();
      await new Promise(r => setTimeout(r, 800));
      const ce = document.getElementById('expense-list-container');
      const wrap = ce.querySelector('.table-scroll');
      const btn = ce.querySelector('button[data-tx-action="edit"]');
      const cell = btn ? btn.closest('td') : null;
      const br = btn ? btn.getBoundingClientRect() : null;
      const cr = cell ? cell.getBoundingClientRect() : null;
      const wrapRect = wrap ? wrap.getBoundingClientRect() : null;
      // tombol dianggap TIDAK terpotong bila berada dalam area yang bisa digapai (lebar >= 32px & tinggi >= 32px)
      const utuh = btn ? (br.width >= 32 && br.height >= 32) : false;
      const butuhScroll = wrap ? wrap.scrollWidth > wrap.clientWidth + 1 : false;
      const bisaScroll = wrap ? getComputedStyle(wrap).overflowX !== 'visible' : false;
      window.app.navigateTo('dashboard'); window.app.render();
      await new Promise(r => setTimeout(r, 800));
      const teks = document.getElementById('view-dashboard').innerText;
      const inc = (document.getElementById('dash-total-income') || {}).textContent || '';
      const exp = (document.getElementById('dash-total-expense') || {}).textContent || '';
      window.app.navigateTo('income'); window.app.render();
      await new Promise(r => setTimeout(r, 700));
      const labelInc = /Histori Pemasukan|Histori Menabung/.test(document.getElementById('view-income').innerText) ? (document.getElementById('view-income').innerText.match(/Histori (Pemasukan|Menabung)/) || [''])[0] : '';
      window.app.navigateTo('settings'); window.app.render();
      await new Promise(r => setTimeout(r, 700));
      const dInput = document.getElementById('settings-daily-budget') || document.querySelector('input[id*="daily"]');
      const mInput = document.getElementById('settings-monthly-budget') || document.querySelector('input[id*="monthly"]');
      return {
        expRows: ce.querySelectorAll('table.invest-table tbody tr').length,
        tombolEdit: ce.querySelectorAll('button[data-tx-action="edit"]').length,
        utuh: utuh, w: br ? Math.round(br.width) : 0, h: br ? Math.round(br.height) : 0,
        butuhScroll: butuhScroll, bisaScroll: bisaScroll,
        inc: inc, exp: exp, teksDasbor: teks.replace(/\s+/g, ' ').slice(0, 120),
        labelInc: labelInc,
        daily: dInput ? dInput.value : '(tidak ada)', monthly: mInput ? mInput.value : '(tidak ada)',
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    `);
    check(`MOBILE ${vp.w}: tombol Edit tampil UTUH (>=32x32px)`, r.tombolEdit >= 1 && r.utuh === true, JSON.stringify({ n: r.tombolEdit, w: r.w, h: r.h }));
    check(`MOBILE ${vp.w}: tabel aksi dapat digapai (scroll horizontal diizinkan bila perlu)`, r.bisaScroll === true || r.butuhScroll === false, JSON.stringify({ perlu: r.butuhScroll, bisa: r.bisaScroll }));
    check(`MOBILE ${vp.w}: Total Pemasukan dasbor = Rp 1.000.000`, r.inc.includes('1.000.000'), r.inc);
    check(`MOBILE ${vp.w}: Total Pengeluaran dasbor = Rp 240.000`, r.exp.includes('240.000'), r.exp);
    check(`MOBILE ${vp.w}: label grafik pemasukan = "Histori Pemasukan"`, r.labelInc === 'Histori Pemasukan', r.labelInc);
    check(`MOBILE ${vp.w}: batas belanja Rp 0 tetap 0 (daily)`, String(r.daily) === '0', String(r.daily));
    check(`MOBILE ${vp.w}: batas bulanan Rp 0 tetap 0`, String(r.monthly) === '0', String(r.monthly));
    check(`MOBILE ${vp.w}: tanpa overflow halaman`, r.overflow <= 1, String(r.overflow));
  }
  // DESKTOP: aturan mobile tidak boleh berlaku
  await setVp(1280, 900, false); await sleep(500);
  const d = await evaluate(`
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 800));
    const ce = document.getElementById('expense-list-container');
    const tbl = ce.querySelector('.invest-table');
    return { minWidth: getComputedStyle(tbl).minWidth, overflow: document.documentElement.scrollWidth - window.innerWidth };
  `);
  check('DESKTOP: aturan min-width mobile TIDAK berlaku (min-width 0/auto)', d.minWidth === '0px' || d.minWidth === 'auto', d.minWidth);
  check('DESKTOP: tanpa overflow', d.overflow <= 1, String(d.overflow));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji mobile-only berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI MOBILE-ONLY: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
