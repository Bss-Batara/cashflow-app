/** Uji 4 revisi: judul breakdown pengeluaran, grafik pemasukan (semua tanggal),
 *  kategori investment-general tidak tampil, grafik tabungan hijau tua. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9811;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-rev4-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => {});
  const d = await evaluate(`
    const store = window.financeStore;
    // Pemasukan pada BANYAK tanggal berbeda dalam bulan berjalan (kasus pengguna: 1,2,3,9,26,28)
    const tgl = ['01','02','03','09','26','28'].map(dd => '2026-11-' + dd);
    const rows = tgl.map((d, i) => ({ id: 'i' + i, type: 'income', title: 'Masuk ' + d, amount: 100000 * (i + 1), category: 'Gaji', date: d, wallet: 'Bank', note: '' }));
    rows.push({ id: 'e1', type: 'expense', title: 'Belanja', amount: 50000, category: 'Konsumsi', date: '2026-11-05', wallet: 'Tunai', note: '' });
    store.saveTransactions(rows);
    // tabungan: kategori harus dari daftar yang tersedia
    store.saveInvestments([{ id: 'v1', name: 'Emas', code: 'EMAS', category: 'Emas', buyPrice: 500000, currentPrice: 500000, units: 1, unitMultiplier: 1, unitName: 'gram', dateBought: '2026-11-02', notes: '' }]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1');
    window.cashflowDateRange.set('2026-11-01', '2026-11-28');   // rentang sesuai laporan pengguna
    // tangkap seri yang dikirim ke kanvas pemasukan & tabungan
    window.__seri = {};
    const real = window.FinCharts.renderCashFlowChart;
    window.FinCharts.renderCashFlowChart = function (canvasId, data, opts) { window.__seri[canvasId] = { n: (data || []).length, labels: (data || []).map(x => x.label), opts: opts || {} }; return real.call(this, canvasId, data, opts); };
    window.app.navigateTo('income'); window.app.render();
    await new Promise(r => setTimeout(r, 1200));
    const seriIncome = window.__seri['income-savings-chart'] || { n: 0, labels: [] };
    const ve = document.getElementById('view-income').innerText;
    window.app.navigateTo('portfolio'); window.app.render();
    await new Promise(r => setTimeout(r, 1000));
    const seriSav = window.__seri['savings-history-chart'] || { n: 0, labels: [], opts: {} };
    const vp = document.getElementById('view-portfolio').innerText;
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 900));
    const vx = document.getElementById('view-expenses').innerText;
    return {
      incomeLabels: seriIncome.labels, incomeCount: seriIncome.n,
      savingsOpts: seriSav.opts, savingsCount: seriSav.n,
      judulBreakdown: /Rincian Sumber Pengeluaran/.test(vx),
      adaInvestmentGeneral: /investment-general/i.test(vp) || /investment-general/i.test(ve),
      kategoriTabungan: (function () { const tb = document.querySelectorAll('#portfolio-table-body tr'); return tb.length ? tb[0].innerText.replace(/\s+/g, ' ').slice(0, 60) : ''; })(),
      jenisKategori: store.getInvestments().map(i => i.category)
    };
  `);
  console.log('  data:', JSON.stringify(d).slice(0, 460));
  check('2) GRAFIK PEMASUKAN: memuat SEMUA tanggal pemasukan dalam rentang (01,02,03,09,26,28)', d.incomeCount === 6 && ['11-01','11-02','11-03','11-09','11-26','11-28'].every(x => d.incomeLabels.indexOf(x) >= 0), JSON.stringify(d.incomeLabels));
  check('1) JUDUL breakdown pengeluaran = "Rincian Sumber Pengeluaran"', d.judulBreakdown === true);
  check('3) kategori "investment-general" TIDAK tampil', d.adaInvestmentGeneral === false, JSON.stringify({ kategori: d.jenisKategori }));
  check('3) kategori tabungan dari daftar yang tersedia (mis. Emas)', (d.jenisKategori || []).every(k => ['Dana Darurat','Saham','Reksadana','Emas','Kripto','Obligasi'].indexOf(k) >= 0), JSON.stringify(d.jenisKategori));
  check('4) GRAFIK TABUNGAN memakai hijau tua', d.savingsOpts && d.savingsOpts.incomeColorTop === '#14532d' && d.savingsOpts.incomeColorBottom === '#065f46', JSON.stringify(d.savingsOpts));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI REVISI (4): ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
