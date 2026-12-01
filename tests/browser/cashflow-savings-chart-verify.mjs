/** Uji grafik Tabungan: tinggi batang proporsional terhadap nominal (mobile 390px). */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9771;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-sav-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  const d = await evaluate(`
    const store = window.financeStore;
    // tiga tabungan dengan nominal SANGAT berbeda (kasus pengguna)
    store.saveInvestments([
      { id: 'v1', name: 'Emas', code: 'E1', category: 'Emas', buyPrice: 2000000, currentPrice: 2000000, units: 1, unitMultiplier: 1, unitName: 'gram', dateBought: '2026-11-02', notes: '' },
      { id: 'v2', name: 'Saham', code: 'S1', category: 'Saham', buyPrice: 1000000, currentPrice: 1000000, units: 1, unitMultiplier: 1, unitName: 'lot', dateBought: '2026-11-10', notes: '' },
      { id: 'v3', name: 'Reksadana', code: 'R1', category: 'Reksadana', buyPrice: 1000, currentPrice: 1000, units: 1, unitMultiplier: 1, unitName: 'unit', dateBought: '2026-11-28', notes: '' }
    ]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1');
    window.cashflowDateRange.set('2026-11-01', '2026-11-29');
    // tangkap seri yang dikirim ke grafik tabungan
    window.__seri = null;
    const asli = window.FinCharts.renderCashFlowChart;
    window.FinCharts.renderCashFlowChart = function (canvasId, data, opts) {
      if (canvasId === 'savings-history-chart') window.__seri = { nilai: (data || []).map(x => x.income), labels: (data || []).map(x => x.label), opts: opts || {} };
      return asli.call(this, canvasId, data, opts);
    };
    window.app.navigateTo('portfolio'); window.app.render();
    await new Promise(r => setTimeout(r, 1500));
    // ukur tinggi batang dari piksel: hitung piksel berwarna per kolom
    const canvas = document.getElementById('savings-history-chart');
    let tinggiBatang = [];
    if (canvas) {
      const c = canvas.getContext('2d');
      const w = canvas.width; const h = canvas.height;
      const img = c.getImageData(0, 0, w, h).data;
      const kolom = [];
      for (let x = 0; x < w; x += 1) {
        let n = 0;
        for (let y = 0; y < h; y += 1) { const i = (y * w + x) * 4; const rr = img[i], gg = img[i + 1], bb = img[i + 2], aa = img[i + 3]; if (aa > 50 && gg > 60 && gg > rr + 18 && gg > bb + 18) n += 1; }
        kolom.push(n);
      }
      // kelompokkan kolom berisi batang (abaikan gridline tipis: ambil kolom dengan piksel > 20)
      let grup = []; let mulai = -1;
      for (let x = 0; x < kolom.length; x += 1) {
        const ada = kolom[x] > 4;
        if (ada && mulai < 0) mulai = x;
        if ((!ada || x === kolom.length - 1) && mulai >= 0) { grup.push(Math.max(...kolom.slice(mulai, x + 1))); mulai = -1; }
      }
      tinggiBatang = grup;
    }
    return { seri: window.__seri, tinggiBatang: tinggiBatang, tinggiCanvas: canvas ? canvas.height : 0, opts: (window.__seri || {}).opts };
  `);
  console.log('  data: ' + JSON.stringify(d).slice(0, 400));
  check('1) Nilai seri = nominal transaksi (2.000.000, 1.000.000, 1.000) — bukan total berjalan', d.seri && d.seri.nilai.length === 3 && d.seri.nilai[0] === 2000000 && d.seri.nilai[1] === 1000000 && d.seri.nilai[2] === 1000, JSON.stringify((d.seri || {}).nilai));
  const t = d.tinggiBatang || [];
  check('2) Batang utama tergambar (2 nominal terbesar)', t.length >= 2, JSON.stringify(t));
  check('3) Batang 2.000.000 LEBIH TINGGI dari 1.000.000 (proporsional, bukan seragam)', t.length >= 2 && t[0] > t[1] * 1.5, JSON.stringify(t));
  const rasio = t.length >= 2 && t[0] > 0 ? t[1] / t[0] : 0;
  check('4) Rasio tinggi = rasio nominal (1jt/2jt = 0.5) dan batang Rp1.000 terskala ~0 (benar)', rasio > 0.42 && rasio < 0.58 && (t[2] === undefined || t[2] <= 3), 'rasio=' + rasio.toFixed(3) + ' | batang=' + JSON.stringify(t));
  check('5) Warna grafik tabungan tetap hijau tua', d.opts && d.opts.incomeColorTop === '#14532d', JSON.stringify(d.opts));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI GRAFIK TABUNGAN: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
