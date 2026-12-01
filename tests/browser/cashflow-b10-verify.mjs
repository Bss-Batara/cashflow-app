/** Verifikasi Batch 10 (semua revisi) di browser nyata, multi-viewport. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9781;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const isGreen = (c) => /rgb\(16, 185, 129\)|rgb\(5, 150, 105\)/.test(c);
const isRed = (c) => /rgb\(239, 68, 68\)|rgb\(190, 18, 60\)|rgb\(225, 29, 72\)/.test(c);

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b10-'));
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
const seed = (income, expense) => evaluate(`
  const pad = (n) => String(n).padStart(2, '0');
  const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const first = today.slice(0, 7) + '-01';
  const list = [];
  if (${income} > 0) list.push({ id: 'i1', type: 'income', title: 'Gaji uji', amount: ${income}, category: 'Gaji', date: today, wallet: 'Bank', note: '' });
  if (${expense} > 0) { list.push({ id: 'e1', type: 'expense', title: 'Belanja uji', amount: ${expense}, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' }); list.push({ id: 'e2', type: 'expense', title: 'Belanja uji 2', amount: Math.round(${expense} / 2), category: 'Konsumsi', date: first, wallet: 'Tunai', note: '' }); }
  window.financeStore.saveTransactions(list);
  window.financeStore.saveInvestments([]);
  window.app.render();
  return true;
`);

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  /* B10-07 favicon */
  const fav = await evaluate(`
    const link = document.querySelector('link[rel="icon"]');
    return { ada: !!link, href: link ? link.getAttribute('href').slice(0, 60) : '', svg: link ? link.getAttribute('href').includes('svg') : false };
  `);
  check('B10-07: favicon Rp terpasang (menggantikan globe bawaan browser)', fav.ada === true && fav.svg === true, JSON.stringify(fav));

  /* B10-03/04: navigasi mobile */
  await setVp(390, 844); await sleep(400);
  const nav = await evaluate(`
    const items = [...document.querySelectorAll('.mobile-nav-item')].map(a => ({ view: a.getAttribute('data-view'), label: a.textContent.trim() }));
    return { items: items, count: items.length, text: items.map(i => i.label).join('|') };
  `);
  check('B10-03: navigasi mobile memuat item "Laporan" (Reports dapat diakses)', nav.items.some((i) => i.view === 'reports'), JSON.stringify(nav.text));
  check('B10-04: nama konsisten "Tabungan" (tanpa "Portofolio") di nav mobile', nav.text.includes('Tabungan') && !nav.text.includes('Portofolio'), nav.text);
  const navClick = await evaluate(`
    const el = document.querySelector('.mobile-nav-item[data-view="reports"]');
    if (!el) return { ok: false };
    el.click(); await new Promise(r => setTimeout(r, 500));
    const view = document.getElementById('view-reports');
    return { ok: true, active: view.classList.contains('active'), title: (document.getElementById('desktop-page-title')||{}).textContent || '', visible: getComputedStyle(view).display !== 'none' };
  `);
  check('B10-03: menekan "Laporan" membuka halaman Analisis & Laporan di mobile', navClick.ok && navClick.active === true, JSON.stringify(navClick));
  const desktopNav = await evaluate(`
    const items = [...document.querySelectorAll('.nav-item span')].map(s => s.textContent.trim());
    return items;
  `);
  check('B10-04: sidebar desktop juga memakai "Tabungan"', desktopNav.includes('Tabungan') && !desktopNav.some((l) => /Portofolio/.test(l)), JSON.stringify(desktopNav));

  /* B10-02: kartu net worth mobile */
  await setVp(390, 844); await sleep(300);
  await seed(9000000, 0); await sleep(700);
  await evaluate("window.app.navigateTo('dashboard'); return true;"); await sleep(700);
  const nwPos = await evaluate(`
    const card = document.getElementById('mobile-networth-card');
    const val = document.getElementById('mobile-networth');
    const cs = getComputedStyle(card);
    const r = card.getBoundingClientRect();
    return {
      exists: !!card, visible: cs.display !== 'none', top: Math.round(r.top),
      bg: cs.backgroundImage + cs.backgroundColor, value: val ? val.textContent : '', valueColor: val ? getComputedStyle(val).color : '',
      label: (card.querySelector('.metric-label')||{}).textContent || '', sub: (card.querySelector('.metric-sub')||{}).textContent || '',
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      afterChart: (() => { const c = document.getElementById('portfolio-donut-chart'); return c ? c.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING : 0; })(),
      inDashboard: !!(card && card.closest('#view-dashboard'))
    };
  `);
  check('B10-02/B11-02: kartu Total Kekayaan Bersih tampil di RINGKASAN (mobile)', nwPos.exists && nwPos.visible === true && nwPos.inDashboard === true, JSON.stringify({ visible: nwPos.visible, dashboard: nwPos.inDashboard }));
  check('B10-02: label & deskripsi sesuai', /TOTAL KEKAYAAN BERSIH/i.test(nwPos.label) && /Kas \+ Nilai Investasi/.test(nwPos.sub), `${nwPos.label} / ${nwPos.sub}`);
  check('B10-02: nilai > 0 → latar hijau + teks putih', isGreen(nwPos.bg) && nwPos.valueColor === 'rgb(255, 255, 255)', `${nwPos.bg.slice(0, 40)} / ${nwPos.valueColor}`);
  check('B10-02/B11-02: kartu tepat di bawah pie chart alokasi & tanpa overflow', nwPos.afterChart > 0 && nwPos.overflow <= 1, JSON.stringify({ after: nwPos.afterChart, overflow: nwPos.overflow }));
  await seed(0, 5000000); await sleep(700);
  const nwNeg = await evaluate(`
    const card = document.getElementById('mobile-networth-card');
    const val = document.getElementById('mobile-networth');
    return { bg: getComputedStyle(card).backgroundImage + getComputedStyle(card).backgroundColor, color: getComputedStyle(val).color, value: val.textContent, netWorth: window.financeStore.getNetWorth() };
  `);
  check('B10-02: nilai <= 0 → latar merah + teks putih', isRed(nwNeg.bg) && nwNeg.color === 'rgb(255, 255, 255)', `${nwNeg.bg.slice(0, 40)} / ${nwNeg.color} (netWorth=${nwNeg.netWorth})`);
  const desktopHidden = await evaluate("return getComputedStyle(document.getElementById('mobile-networth-card')).display;");
  await setVp(1280, 900); await sleep(400);
  const desktopHidden2 = await evaluate("return getComputedStyle(document.getElementById('mobile-networth-card')).display;");
  check('B10-02: kartu khusus mobile (tidak menggandakan badge desktop)', desktopHidden !== 'none' && desktopHidden2 === 'none', `mobile=${desktopHidden} desktop=${desktopHidden2}`);

  /* B10-08: kartu tabungan */
  await evaluate("window.app.navigateTo('portfolio'); return true;"); await sleep(600);
  const savingsCard = await evaluate(`
    const text = document.getElementById('view-portfolio').innerText;
    const card = [...document.querySelectorAll('#view-portfolio .metric-card')].find(c => /TABUNGAN/i.test(c.innerText));
    const icon = card ? card.querySelector('.metric-icon-wrap').innerHTML : '';
    return { helperGone: !/Total nominal tabungan Anda/.test(text), piggy: /M4 19h16/.test(icon), label: card ? card.querySelector('.metric-label').textContent.trim() : '' };
  `);
  check('B10-08: helper "Total nominal tabungan Anda" dihapus', savingsCard.helperGone === true);
  check('B10-08: ikon celengan tetap pada kartu tabungan', savingsCard.piggy === true, savingsCard.label);

  /* B10-01: halaman Pengeluaran */
  await setVp(390, 844); await sleep(300);
  await seed(0, 400000); await sleep(600);
  await evaluate("window.app.navigateTo('expenses'); return true;"); await sleep(900);
  const exp = await evaluate(`
    const view = document.getElementById('view-expenses');
    const canvas = document.getElementById('expense-history-chart');
    let painted = 0;
    if (canvas) { const c = canvas.getContext('2d'); const d = c.getImageData(0, 0, canvas.width, canvas.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) { painted += 1; if (painted > 400) break; } }
    const text = view.innerText;
    return {
      chart: !!canvas, painted: painted, chartVisible: canvas ? getComputedStyle(canvas).display !== 'none' : false,
      today: /Pengeluaran Hari Ini/i.test(text), sum: !!document.getElementById('expense-today-sum'),
      gauge: !!document.getElementById('expense-daily-gauge'), info: !!document.getElementById('expense-daily-info'),
      pill: !!document.getElementById('expense-daily-status-pill'),
      filters: document.querySelectorAll('#view-expenses .pill-btn').length,
      list: !!document.querySelector('#view-expenses .tx-list, #expense-list-container'),
      overflow: document.documentElement.scrollWidth - window.innerWidth
    };
  `);
  check('B10-01: grafik Histori Pengeluaran benar-benar tergambar (data nyata)', exp.chart === true && exp.painted > 50, JSON.stringify({ painted: exp.painted }));
  check('B10-01: fitur Harian dipertahankan (hari ini, limit, gauge, status)', exp.today && exp.sum && exp.gauge && exp.info && exp.pill, JSON.stringify(exp));
  check('B10-01: filter & daftar transaksi tetap ada', exp.filters >= 5 && exp.list === true, `filter=${exp.filters}`);
  check('B10-01: halaman Pengeluaran tanpa overflow di mobile', exp.overflow <= 1, `${exp.overflow}px`);

  /* B10-06: posisi tombol Rentang Data */
  await evaluate("window.app.navigateTo('dashboard'); return true;"); await sleep(700);
  const drPos = await evaluate(`
    const btn = document.getElementById('dash-range-open');
    const cs = getComputedStyle(btn);
    const r = btn.getBoundingClientRect();
    const main = document.querySelector('.main-content') || document.body;
    const mr = main.getBoundingClientRect();
    const desc = document.getElementById('desktop-page-desc');
    const card = document.getElementById('dash-netflow-card');
    const cardTop = card ? card.getBoundingClientRect().top : 0;
    return {
      leftAligned: Math.abs((r.left - mr.left) - 24) < 60 || r.left - mr.left < 80,
      marginTop: parseFloat(cs.marginTop), marginBottom: parseFloat(cs.marginBottom),
      gapAbove: desc ? Math.round(r.top - desc.getBoundingClientRect().bottom) : -1,
      gapBelow: Math.round(cardTop - r.bottom)
    };
  `);
  check('B10-06: tombol Rentang Data rata kiri (tidak di tengah)', drPos.leftAligned === true, JSON.stringify(drPos));
  check('B10-06: ada jarak dari subtitle dan dari kartu Net Cash Flow', drPos.gapAbove >= 4 && drPos.gapBelow >= 8, JSON.stringify({ atas: drPos.gapAbove, bawah: drPos.gapBelow }));
  check('B10-06: margin proporsional (atas 10 / bawah 18 px)', drPos.marginTop === 10 && drPos.marginBottom === 18, `${drPos.marginTop}/${drPos.marginBottom}`);

  /* B10-05: urutan halaman Pemasukan */
  await evaluate("window.app.navigateTo('income'); return true;"); await sleep(900);
  const order = await evaluate(`
    const view = document.getElementById('view-income');
    const total = (view.innerText.match(/total pemasukan/i) || [])[0] ? 1 : 0;
    const chart = document.getElementById('income-savings-chart');
    const list = document.getElementById('income-list-container');
    const totalCard = view.querySelector('.metric-card');
    return {
      total: total, hasChart: !!chart, hasList: !!list,
      totalBeforeChart: totalCard && chart ? (totalCard.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 : false,
      chartBeforeList: chart && list ? (chart.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 : false
    };
  `);
  check('B10-05: urutan Pemasukan = Total Pemasukan → grafik → daftar', order.total === 1 && order.totalBeforeChart === true && order.chartBeforeList === true, JSON.stringify(order));

  /* B10-09: default Date Range bulan berjalan */
  const dr = await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const from = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01';
    const to = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    localStorage.removeItem('cf.dateRange.v1');
    window.cashflowDateRange.reset();
    window.cashflowDateRange.__open();
    await new Promise(r => setTimeout(r, 400));
    return { from: document.getElementById('range-from').value, to: document.getElementById('range-to').value, expectedFrom: from, expectedTo: to };
  `);
  check('B10-09: default From = tanggal 1 bulan berjalan', dr.from === dr.expectedFrom, `${dr.from} vs ${dr.expectedFrom}`);
  check('B10-09: default To = hari ini', dr.to === dr.expectedTo, `${dr.to} vs ${dr.expectedTo}`);

  /* B10-10/11: modal & responsif di 3 ukuran mobile */
  for (const vp of [{ w: 360, h: 640 }, { w: 390, h: 844 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(400);
    const m = await evaluate(`
      const modal = document.getElementById('range-modal');
      const content = modal.querySelector('.modal-content');
      const r = content.getBoundingClientRect();
      const cs = getComputedStyle(content);
      const radius = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(v => parseFloat(v));
      return {
        allRounded: radius.every(v => v >= 8),
        centerX: Math.abs((r.left + r.width / 2) - window.innerWidth / 2) <= 3,
        gapBottom: Math.round(window.innerHeight - r.bottom),
        clipped: r.top < 0 || r.bottom > window.innerHeight + 1,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        scrollable: getComputedStyle(content).overflowY !== 'visible',
        buttons: !!document.getElementById('range-reset') && !!document.getElementById('range-close') && !!document.getElementById('range-confirm')
      };
    `);
    check(`B10-10 ${vp.w}x${vp.h}: terpusat, sudut membulat, tidak terpotong, tidak menempel bawah`,
      m.allRounded && m.centerX && m.clipped === false && m.gapBottom > 20 && m.overflow <= 1,
      JSON.stringify({ rounded: m.allRounded, cx: m.centerX, gap: m.gapBottom, clipped: m.clipped }));
    check(`B10-10 ${vp.w}x${vp.h}: Reset/Close/Confirm lengkap & dapat di-scroll`, m.buttons === true && m.scrollable === true);
    await evaluate("document.getElementById('range-close').click(); return true;"); await sleep(150);
  }

  /* B10-11: audit responsif halaman utama */
  for (const vp of [{ w: 1280, h: 900 }, { w: 390, h: 844 }, { w: 360, h: 640 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(350);
    let worst = 0; let worstView = '';
    for (const view of ['dashboard', 'expenses', 'income', 'portfolio', 'reports', 'settings']) {
      await evaluate(`window.app.navigateTo('${view}'); return true;`);
      await sleep(350);
      const over = await evaluate('return document.documentElement.scrollWidth - window.innerWidth;');
      if (over > worst) { worst = over; worstView = view; }
    }
    check(`B10-11 ${vp.w}x${vp.h}: tidak ada overflow horizontal di semua halaman`, worst <= 1, `terburuk ${worst}px di ${worstView}`);
  }

  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi Batch 10 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 10: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
