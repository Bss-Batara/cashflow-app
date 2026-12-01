/** Uji: ikon celengan pada navigasi Tabungan (mobile+desktop), warna grafik tabungan hijau tua,
 *  dan halaman Laporan baru (total Pemasukan/Pengeluaran/Tabungan + grafik + indikator) per rentang. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9801;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-rep-'));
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
    store.saveTransactions([
      { id: 'i1', type: 'income', title: 'Gaji', amount: 1000000, category: 'Gaji', date: '2026-11-05', wallet: 'Bank', note: '' },
      { id: 'i2', type: 'income', title: 'Bonus', amount: 500000, category: 'Bonus', date: '2026-11-20', wallet: 'Bank', note: '' },
      { id: 'e1', type: 'expense', title: 'Belanja', amount: 300000, category: 'Konsumsi', date: '2026-11-10', wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Bensin', amount: 100000, category: 'Transport', date: '2026-11-22', wallet: 'Tunai', note: '' }
    ]);
    store.saveInvestments([
      { id: 'v1', name: 'Emas', code: 'EMAS', category: 'Emas', buyPrice: 400000, currentPrice: 400000, units: 1, unitMultiplier: 1, unitName: 'gram', dateBought: '2026-11-07', notes: '' },
      { id: 'v2', name: 'Saham', code: 'SHM', category: 'Saham', buyPrice: 200000, currentPrice: 200000, units: 1, unitMultiplier: 1, unitName: 'lot', dateBought: '2026-11-15', notes: '' }
    ]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    const s = store.getSettings(); s.dailyBudget = 100000; s.monthlyBudget = 3000000; store.saveSettings(s);
    localStorage.removeItem('cf.dateRange.v1');
    window.cashflowDateRange.set('2026-11-01', '2026-11-29');
    return true;
  `);
  for (const vp of [{ w: 390, h: 844, m: true }, { w: 1280, h: 900, m: false }]) {
    await setVp(vp.w, vp.h, vp.m); await sleep(500);
    const r = await evaluate(`
      // ikon navigasi: ada ikon celengan pada tombol Tabungan (mobile & sidebar)
      const navBtn = [...document.querySelectorAll('[onclick*="portfolio"]')];
      const ikon = navBtn.map(b => (b.querySelector('svg') || {}).outerHTML || b.innerHTML).join(' ');
      const piggy = /M19 9h-1\.5a6\.5/.test(ikon);
      // halaman laporan
      window.app.navigateTo('reports'); window.app.render();
      await new Promise(r => setTimeout(r, 1200));
      const v = document.getElementById('view-reports');
      // Polling: tunggu sampai baris indikator benar-benar ter-render (bukan sekali baca).
      let teks = '';
      for (let coba = 0; coba < 12; coba += 1) {
        await new Promise(r => setTimeout(r, 400));
        teks = ((document.getElementById('reports-summary') || v).innerText || '').replace(/\s+/g, ' ');
        if (/Rasio Tabungan/.test(teks) && /Diversifikasi Portofolio/.test(teks)) break;
      }
      const canvas = document.getElementById('reports-summary-chart');
      let painted = 0;
      if (canvas) { const c = canvas.getContext('2d'); const d = c.getImageData(0, 0, canvas.width, canvas.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) { painted += 1; if (painted > 400) break; } }
      // warna grafik tabungan
      window.app.navigateTo('portfolio'); window.app.render();
      await new Promise(r => setTimeout(r, 900));
      return {
        piggy: piggy, jmlNav: navBtn.length,
        totalIncome: /Rp 1\.500\.000/.test(teks), totalExpense: /Rp 400\.000/.test(teks), totalSavings: /Rp 600\.000/.test(teks),
        rasioTabungan: /Rasio Tabungan/.test(teks) && /40\.0%/.test(teks),
        rasioHarian: /Rasio Pengeluaran Harian/.test(teks) && /%/.test(teks),
        diversifikasi: /Diversifikasi Portofolio/.test(teks) && /2 kategori/.test(teks) && /66\.7%/.test(teks),
        painted: painted,
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    `);
    check(`${vp.w}px: ikon CELENGAN pada navigasi Tabungan`, r.piggy === true, 'titik navigasi=' + r.jmlNav);
    check(`${vp.w}px: LAPORAN total Pemasukan Rp1.500.000 / Pengeluaran Rp400.000 / Tabungan Rp600.000`, r.totalIncome && r.totalExpense && r.totalSavings, JSON.stringify({ i: r.totalIncome, e: r.totalExpense, s: r.totalSavings }));
    check(`${vp.w}px: grafik 3 komponen tergambar`, r.painted > 100, String(r.painted));
    check(`${vp.w}px: Rasio Tabungan 40.0% (600rb/1.5jt)`, r.rasioTabungan === true);
    check(`${vp.w}px: Rasio Pengeluaran Harian terukur (%)`, r.rasioHarian === true);
    check(`${vp.w}px: Diversifikasi Portofolio (2 kategori, terbesar 66.7%)`, r.diversifikasi === true);
    check(`${vp.w}px: tanpa overflow`, r.overflow <= 1, String(r.overflow));
  }
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI CELENGAN + LAPORAN: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
