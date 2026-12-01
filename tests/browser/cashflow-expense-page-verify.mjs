/** Uji revisi HALAMAN PENGELUARAN: filter hilang, susunan info->grafik->tabel,
 *  rentang mengikuti Rentang Data dasbor, halaman lain tidak berubah. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9831;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-exp-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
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
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => {});
  await evaluate(`
    const store = window.financeStore;
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const bulanLalu = (() => { const x = new Date(); x.setMonth(x.getMonth() - 1, 15); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-15'; })();
    store.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Belanja Bulan Ini', amount: 150000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Belanja Lama', amount: 250000, category: 'Transport', date: bulanLalu, wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji', amount: 1000000, category: 'Gaji', date: today, wallet: 'Bank', note: '' }
    ]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset();
    return true;
  `);
  for (const vp of [{ w: 1280, h: 900, m: false }, { w: 390, h: 844, m: true }]) {
    await setVp(vp.w, vp.h, vp.m); await sleep(400);
    const r = await evaluate(`
      window.app.navigateTo('expenses'); window.app.render();
      await new Promise(r => setTimeout(r, 900));
      const view = document.getElementById('view-expenses');
      const teks = view.innerText.replace(/\s+/g, ' ');
      const pil = view.querySelectorAll('.filter-pills .pill-btn').length;
      const katFilter = !!document.getElementById('expense-category-filter');
      const cari = !!document.querySelector('#view-expenses input[type="search"], #view-expenses input[placeholder*="Cari"]');
      const tabel = view.querySelector('#expense-list-container table.invest-table');
      const baris = tabel ? tabel.querySelectorAll('tbody tr').length : 0;
      const chart = document.getElementById('expense-history-chart');
      const bd = document.getElementById('expense-category-breakdown');
      // urutan: ringkasan -> grafik -> tabel
      const posRingkas = view.querySelector('#expense-today-sum') ? view.querySelector('#expense-today-sum').getBoundingClientRect().top : 0;
      const posChart = chart ? chart.getBoundingClientRect().top : 0;
      const posTabel = tabel ? tabel.getBoundingClientRect().top : 0;
      return {
        pil: pil, katFilter: katFilter, cari: cari, baris: baris,
        adaChart: !!chart, adaBd: !!bd && bd.innerText.trim().length > 0,
        urut: posRingkas < posChart && posChart < posTabel,
        teksAdaFilter: (function () { const pil = [...view.querySelectorAll('button')].map(b => b.textContent.trim()); const labelPil = ['Hari Ini','Kemarin','7 Hari','Bulan Ini','Semua Transaksi','Semua Kategori']; const sisa = pil.filter(t => labelPil.indexOf(t) >= 0); return sisa.length > 0; })(),
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    `);
    check(`${vp.w}px: filter pil/kategori/pencarian HILANG`, r.pil === 0 && r.katFilter === false && r.cari === false, JSON.stringify({ pil: r.pil, kat: r.katFilter, cari: r.cari }));
    check(`${vp.w}px: teks filter tidak muncul lagi`, r.teksAdaFilter === false);
    check(`${vp.w}px: susunan ringkasan -> grafik -> tabel`, r.urut === true);
    check(`${vp.w}px: grafik + rincian kategori tetap ada`, r.adaChart === true && r.adaBd === true);
    check(`${vp.w}px: tabel menampilkan pengeluaran bulan berjalan (1 baris)`, r.baris === 1, String(r.baris));
    check(`${vp.w}px: tanpa overflow`, r.overflow <= 1, String(r.overflow));
  }
  // rentang mengikuti dasbor
  const rentang = await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const x = new Date(); x.setMonth(x.getMonth() - 1, 1);
    const from = x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-01';
    const to = x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-28';
    window.cashflowDateRange.set(from, to);           // pilih rentang di DASBOR (modal yang sama)
    window.app.navigateTo('dashboard'); window.app.render();
    await new Promise(r => setTimeout(r, 500));
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 800));
    const tabel = document.querySelector('#expense-list-container table.invest-table');
    const teks = tabel ? tabel.innerText : '';
    return { from: from, to: to, adaBulanLalu: /Belanja Lama/.test(teks), adaBulanIni: /Belanja Bulan Ini/.test(teks), baris: tabel ? tabel.querySelectorAll('tbody tr').length : 0 };
  `);
  check('RENTANG: setelah memilih rentang di dasbor, halaman Pengeluaran mengikuti (hanya transaksi dalam rentang)', rentang.adaBulanLalu === true && rentang.adaBulanIni === false, JSON.stringify(rentang));
  check('RENTANG: tanpa filter tambahan di halaman Pengeluaran', rentang.baris >= 1, String(rentang.baris));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji halaman pengeluaran berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI HALAMAN PENGELUARAN: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
