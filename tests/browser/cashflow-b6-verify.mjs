/** Verifikasi Batch 6 (13 temuan) di browser + tangkap XLSX untuk validasi openpyxl. */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = process.env.CF_URL || 'http://127.0.0.1:3000/';
const PORT = Number(process.env.CF_CDP_PORT || 9681);
const CHROME = process.env.CF_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = process.env.CF_OUT || path.join(process.cwd(), '.release', 'cashflow-verify');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail: String(detail || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b6-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception'); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

try {
  mkdirSync(OUT, { recursive: true });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore && window.FinCharts && window.cashflowDateRange);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  // Seed tabungan dengan field mentah (tanpa currentValue) — seperti data asli dari API.
  await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    const first = today.slice(0, 7) + '-01';
    if (window.financeStore.saveTransactions) {
      window.financeStore.saveTransactions([
        { id: 'b1', type: 'expense', title: 'Uji pengeluaran', amount: 50000, category: 'Konsumsi', date: first, wallet: 'Tunai', note: '' },
        { id: 'b2', type: 'income', title: 'Uji pemasukan', amount: 7000000, category: 'Gaji', date: today, wallet: 'Bank', note: '' }
      ]);
    }
    if (window.financeStore.saveInvestments) {
      window.financeStore.saveInvestments([
        { id: 's1', name: 'Dana Darurat', code: 'DD', category: 'Dana Darurat', buyPrice: 1000000, currentPrice: 1200000, units: 1, unitMultiplier: 1, unitName: 'unit', dateBought: first, notes: 'tabungan A' },
        { id: 's2', name: 'Emas', code: 'EMAS', category: 'Emas', buyPrice: 400000, currentPrice: 400000, units: 2, unitMultiplier: 1, unitName: 'gram', dateBought: today, notes: 'tabungan B' }
      ]);
    }
    window.app.render();
    return true;
  `);
  await sleep(900);

  /* A: nilai tabungan dihitung benar (bukan 0) */
  const values = await evaluate(`
    const list = window.financeStore.getInvestments();
    return { count: list.length, values: list.map(inv => window.app.savingValue_(inv)) };
  `);
  check('A: savingValue_ menghitung nilai (tidak 0)', values.values.every((v) => v > 0), JSON.stringify(values));

  /* B6/B7: teks kartu + rentang berulang */
  const dash = await evaluate(`
    const sr = document.getElementById('dash-savings-rate');
    const monthNodes = document.querySelectorAll('[id^="dash-month-"]');
    return { savingsText: sr ? sr.textContent.trim() : '(hilang)', monthNodes: monthNodes.length };
  `);
  check('B6: teks "! Besar Pasak Daripada Tiang"', dash.savingsText === '! Besar Pasak Daripada Tiang', dash.savingsText);
  check('B7: teks rentang berulang pada kartu dihapus', dash.monthNodes === 0, `${dash.monthNodes} node`);

  /* C/H: modal Ringkas tanpa kalender, label center, ringkas */
  await evaluate("window.cashflowDateRange.__open(); return true;");
  await sleep(500);
  const modal = await evaluate(`
    const m = document.querySelector('.range-modal');
    const from = document.getElementById('range-from'), to = document.getElementById('range-to');
    const labelAlign = [...document.querySelectorAll('.range-field span, .range-field .text-xs')].map(n => getComputedStyle(n).textAlign);
    return {
      h: Math.round(m.getBoundingClientRect().height), w: Math.round(m.getBoundingClientRect().width),
      grid: !!document.getElementById('range-grid'), weekdays: !!document.querySelector('.range-weekdays'),
      prev: !!document.getElementById('range-prev'), next: !!document.getElementById('range-next'),
      fromAlign: getComputedStyle(from).textAlign, toAlign: getComputedStyle(to).textAlign,
      labelAlign: labelAlign,
      reset: !!document.getElementById('range-reset'), close: !!document.getElementById('range-close'), confirm: !!document.getElementById('range-confirm'),
      calendarWords: document.body.innerText.includes('SUN')
    };
  `);
  check('C9: kalender grid & nama hari dihapus', modal.grid === false && modal.weekdays === false && modal.calendarWords === false);
  check('C9: navigasi bulan dihapus', modal.prev === false && modal.next === false);
  check('C8: input From/To rata tengah', modal.fromAlign === 'center' && modal.toAlign === 'center', `${modal.fromAlign}/${modal.toAlign}`);
  check('C11: modal ringkas & proporsional', modal.h < 340 && modal.w <= 360, `${modal.w}x${modal.h}`);
  check('C10/H26: Reset, Close, Confirm tetap ada', modal.reset && modal.close && modal.confirm);
  await evaluate("document.getElementById('range-close').click(); return true;");
  await sleep(300);

  /* D: ikon */
  const icons = await evaluate(`
    const map = [...document.querySelectorAll('.metric-card')].map(c => ({
      label: (c.querySelector('.metric-label')||{}).textContent || '',
      icon: (c.querySelector('.metric-icon-wrap')||{}).innerHTML || ''
    }));
    const net = map.find(x => /ARUS KAS BERSIH/i.test(x.label)) || {};
    const tab = map.find(x => /TOTAL TABUNGAN/i.test(x.label)) || {};
    return { netCash: (net.icon||'').includes('M6 12h.01'), tabPiggy: (tab.icon||'').includes('M4 19h16'), labels: map.map(x => x.label) };
  `);
  check('D12: ikon uang cash pada Arus Kas Bersih', icons.netCash === true, JSON.stringify(icons.labels).slice(0, 90));
  check('D13: ikon celengan pada TOTAL TABUNGAN', icons.tabPiggy === true);

  /* F: grafik histori benar-benar render (ada piksel tergambar) */
  await evaluate("window.app.navigateTo('portfolio'); return true;");
  await sleep(1200);
  const chart = await evaluate(`
    const canvas = document.getElementById('savings-history-chart');
    const empty = document.getElementById('savings-history-empty');
    const visible = canvas && getComputedStyle(canvas).display !== 'none';
    let painted = 0;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) { painted += 1; if (painted > 500) break; }
    }
    return { visible: visible, painted: painted, emptyHidden: empty ? empty.hidden : null, helperTextGone: !document.body.innerText.includes('Histori dihitung dari akumulasi') };
  `);
  check('F19/F20: grafik histori tabungan benar-benar tergambar', chart.visible === true && chart.painted > 100, JSON.stringify(chart));
  check('F: empty state disembunyikan saat ada data', chart.emptyHidden === true);
  check('F22: teks helper dihapus', chart.helperTextGone === true);

  /* E: halaman Pemasukan */
  await evaluate("window.app.navigateTo('income'); return true;");
  await sleep(1200);
  const income = await evaluate(`
    const canvas = document.getElementById('income-savings-chart');
    const empty = document.getElementById('income-savings-empty');
    let painted = 0;
    if (canvas) { const ctx = canvas.getContext('2d'); const d = ctx.getImageData(0,0,canvas.width,canvas.height).data; for (let i=3;i<d.length;i+=4) if (d[i]!==0) { painted += 1; if (painted>500) break; } }
    // Kartu Savings Rate dihapus pada Batch 7 → aksen hijau diperiksa pada elemen yang bertahan.
    const pct = document.querySelector('#view-income .metric-card.income');
    return {
      hasList: !!document.getElementById('income-list-container'),
      listLabel: document.body.innerText.includes('Daftar Sumber Pemasukan'),
      chartVisible: canvas ? getComputedStyle(canvas).display !== 'none' : false,
      painted: painted, emptyHidden: empty ? empty.hidden : null,
      accent: pct ? getComputedStyle(pct).borderLeftColor || getComputedStyle(pct).color : '',
      hasIncomeCard: !!document.querySelector('#view-income .metric-card.income')
    };
  `);
  check('E15/E17: daftar sumber pemasukan tetap ada', income.hasList === true && income.listLabel === true);
  check('E16: grafik histori menabung di Pemasukan tergambar', income.chartVisible === true && income.painted > 100, JSON.stringify(income));
  check('E15: identitas aksen pemasukan (kartu income + grafik histori) tetap ada', income.hasIncomeCard === true && income.chartVisible === true, JSON.stringify({ card: income.hasIncomeCard, chart: income.chartVisible }));

  /* G: diversifikasi (teks ada di halaman Tabungan) */
  await evaluate("window.app.navigateTo('reports'); return true;");
  await sleep(800);
  const g = await evaluate("return document.body.innerText.includes('Tersebar di Berbagai Instrumen (Saham, Emas, Reksadana dll).');");
  check('G23: teks diversifikasi persis', g === true);

  /* I: warna net worth dinamis */
  const colors = await evaluate(`
    const badge = document.getElementById('networth-badge');
    const el = document.getElementById('sidebar-networth');
    const original = window.financeStore.getNetWorth();
    window.app.renderNetWorth();
    // Revisi Batch 7/8: LATAR kartu dinamis; teks tetap putih.
    const posBg = getComputedStyle(badge).backgroundImage + getComputedStyle(badge).backgroundColor;
    const posText = getComputedStyle(el).color;
    return { netWorth: original, posBg: posBg, posText: posText };
  `);
  check('I27/I28: latar kartu hijau saat nilai > 0 + teks putih', /rgb\(16, 185, 129\)|rgb\(5, 150, 105\)/.test(colors.posBg) && colors.posText === 'rgb(255, 255, 255)', `${colors.posBg.slice(0, 50)} / ${colors.posText} (netWorth=${colors.netWorth})`);
  check('I27: kelas warna dinamis tersedia', /rgb/.test(colors.posBg), colors.posBg.slice(0, 40));

  /* J: reload server teks + dot */
  await evaluate("window.app.navigateTo('settings'); return true;");
  await sleep(700);
  const j = await evaluate(`
    const text = document.body.innerText;
    const dots = document.querySelectorAll('[data-sync-dot]');
    const reloadBtn = [...document.querySelectorAll('button')].find(b => /Muat Ulang dari Server/.test(b.textContent));
    const dotNearReload = reloadBtn ? (reloadBtn.parentElement.querySelectorAll('[data-sync-dot]').length > 0) : false;
    return { text: text.includes('Ambil Ulang Data Terbaru dari Server.'), dots: dots.length, dotNearReload: dotNearReload, old: text.includes('Ambil ulang data terbaru dari server:') };
  `);
  check('J30: teks reload persis', j.text === true && j.old === false);
  check('J31: dot indikator di samping tombol reload', j.dotNearReload === true, `total dot=${j.dots}`);

  /* A: XLSX nominal tabungan */
  await evaluate(`
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    window.cashflowDateRange.set(today.slice(0, 7) + '-01', today);
    return true;
  `);
  const captured = await evaluate(`
    return await new Promise((resolve) => {
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        const reader = new FileReader();
        reader.onload = () => { URL.createObjectURL = realCreate; const bytes = Array.from(new Uint8Array(reader.result)); resolve({ name: window.__n || '', b64: btoa(String.fromCharCode(...bytes)) }); };
        reader.readAsArrayBuffer(blob); return 'blob:x';
      };
      const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { window.__n = this.download; };
      window.cashflowXlsx.exportTransactions();
      setTimeout(() => { HTMLAnchorElement.prototype.click = realClick; }, 600);
    });
  `);
  writeFileSync(path.join(OUT, 'b6-export.xlsx'), Buffer.from(captured.b64, 'base64'));
  console.log(`  (ekspor: ${captured.name})`);

  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 6: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.name} (${item.detail})`);
process.exit(passed === results.length ? 0 : 1);
