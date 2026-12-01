/** Uji agregasi grafik Cash Flow: nilai berbeda per hari & per seri harus muncul benar. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9941;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-chart-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  for (let i = 0; i < 40; i += 1) { const ok = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ok) break; await sleep(250); }

  const fixture = await evaluate(`
    const store = window.financeStore;
    const pad = (n) => String(n).padStart(2, '0');
    const iso = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    const rows = [];
    for (let i = 6; i >= 0; i -= 1) {
      const day = iso(-i);
      rows.push({ id: 'inc-' + i, type: 'income', title: 'Masuk ' + i, amount: (i + 1) * 100000, category: 'Gaji', date: day, wallet: 'Bank', note: '' });
      rows.push({ id: 'exp-' + i, type: 'expense', title: 'Keluar ' + i, amount: (7 - i) * 50000, category: 'Konsumsi', date: day, wallet: 'Tunai', note: '' });
    }
    const d2 = new Date(); d2.setMonth(d2.getMonth() - 1, 15);
    rows.push({ id: 'lain', type: 'income', title: 'Bulan lain', amount: 9999999, category: 'Gaji', date: d2.getFullYear() + '-' + pad(d2.getMonth() + 1) + '-15', wallet: 'Bank', note: '' });
    store.saveTransactions(rows);
    store.clearSyncQueue && store.clearSyncQueue();
    window.__series = null;
    const real = window.FinCharts.renderCashFlowChart;
    window.FinCharts.renderCashFlowChart = function (canvasId, data) { window.__series = data; return real.call(this, canvasId, data); };
    window.app.navigateTo('dashboard');
    window.app.render();
    await new Promise(r => setTimeout(r, 500));
    const s = window.__series || [];
    return { n: s.length, income: s.map(x => x.income), expense: s.map(x => x.expense), labels: s.map(x => x.label), anyMillion: s.some(x => x.income >= 9999999) };
  `);
  check('GRAFIK: 7 batang untuk 7 hari terakhir', fixture.n === 7, JSON.stringify(fixture.labels));
  check('GRAFIK: pemasukan tampil & berbeda tiap hari (bukan seragam)', fixture.income.every((v) => v > 0) && new Set(fixture.income).size === 7, JSON.stringify(fixture.income));
  check('GRAFIK: pengeluaran berbeda tiap hari', fixture.expense.every((v) => v > 0) && new Set(fixture.expense).size === 7, JSON.stringify(fixture.expense));
  check('GRAFIK: seri income != expense (pemetaan seri benar)', JSON.stringify(fixture.income) !== JSON.stringify(fixture.expense));
  check('GRAFIK: transaksi bulan lain TIDAK ikut terhitung', fixture.anyMillion === false, JSON.stringify(fixture.income));
  check('GRAFIK: nilai hari ini sesuai fixture (100000)', fixture.income[6] === 100000, String(fixture.income[6]));
  check('GRAFIK: nilai hari tertua sesuai fixture (700000)', fixture.income[0] === 700000, String(fixture.income[0]));

  const painted = await evaluate(`
    const c = document.getElementById('cashflow-bar-chart');
    if (!c) return 0;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) { n += 1; if (n > 400) break; }
    return n;
  `);
  check('GRAFIK: kanvas benar-benar tergambar', painted > 100, String(painted));

  /* Grafik lain: pastikan memakai data nyata (bukan dummy) */
  const others = await evaluate(`
    const store = window.financeStore;
    const localDate = store.todayLocalIso_();
    const out = {};
    // donut alokasi tabungan
    store.saveInvestments([{ id: 'i1', name: 'Emas', code: 'EMAS', category: 'Emas', buyPrice: 1000000, currentPrice: 1200000, units: 1, unitMultiplier: 1, unitName: 'gram', dateBought: localDate, notes: '' }]);
    window.app.render();
    await new Promise(r => setTimeout(r, 400));
    const donut = document.getElementById('portfolio-donut-chart');
    out.donutPainted = donut ? (() => { const d = donut.getContext('2d').getImageData(0, 0, donut.width, donut.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) { n += 1; if (n > 300) break; } return n; })() : 0;
    const exp = document.getElementById('expense-history-chart');
    out.expenseChart = exp ? getComputedStyle(exp).display !== 'none' : false;
    const savings = document.getElementById('savings-history-chart');
    out.savingsChart = savings ? getComputedStyle(savings).display !== 'none' : false;
    out.totalSavings = (document.getElementById('port-total-value') || {}).textContent || '';
    return out;
  `);
  check('GRAFIK lain: donut alokasi memakai data nyata & tergambar', others.donutPainted > 100, JSON.stringify(others));
  check('GRAFIK lain: total tabungan dihitung dari data nyata', /Rp/.test(others.totalSavings) && !/Rp 0$/.test(others.totalSavings.trim()), others.totalSavings);
} catch (error) {
  check('uji grafik berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}
const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL UJI GRAFIK: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((r) => !r.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
