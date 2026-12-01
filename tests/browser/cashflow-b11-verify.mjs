/** Verifikasi Batch 11: isolasi desktop/mobile + kartu net worth di Ringkasan (mobile). */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9801;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const isGreen = (c) => /rgb\(16, 185, 129\)|rgb\(5, 150, 105\)/.test(c);
const isRed = (c) => /rgb\(239, 68, 68\)|rgb\(190, 18, 60\)|rgb\(225, 29, 72\)/.test(c);

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b11-'));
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

  // Data uji lokal (bukan data produksi)
  await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    window.financeStore.saveTransactions([
      { id: 'i1', type: 'income', title: 'Gaji uji', amount: 9000000, category: 'Gaji', date: today, wallet: 'Bank', note: '' },
      { id: 'e1', type: 'expense', title: 'Belanja uji panjang sekali untuk uji lebar', amount: 250000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: 'catatan' }
    ]);
    window.financeStore.saveInvestments([]);
    window.app.render();
    return true;
  `);
  await sleep(600);

  /* ---------- DESKTOP ---------- */
  for (const vp of [{ w: 1280, h: 900 }, { w: 1660, h: 900 }]) {
    await setVp(vp.w, vp.h); await sleep(500);
    await evaluate("window.app.navigateTo('dashboard'); return true;"); await sleep(600);
    const d = await evaluate(`
      const nav = document.querySelector('.mobile-nav');
      const navDisplay = nav ? getComputedStyle(nav).display : 'tidak ada';
      const badge = document.getElementById('networth-badge');
      const badgeRect = badge.getBoundingClientRect();
      const br = document.getElementById('sidebar-networth');
      const sidebar = document.querySelector('.sidebar').getBoundingClientRect();
      const rows = [...document.querySelectorAll('#dash-recent-tx-list .tx-item, #dash-recent-tx-list > div')];
      const main = document.querySelector('.main-content').getBoundingClientRect();
      const rowWidths = rows.map(r => Math.round(r.getBoundingClientRect().width));
      const firstRow = rows[0] ? rows[0].getBoundingClientRect() : null;
      const clipping = rows.filter(r => { const x = r.getBoundingClientRect(); return x.right > window.innerWidth + 1 || x.left < -1; }).length;
      return {
        navDisplay: navDisplay,
        badgeVisible: badgeRect.width > 40 && badgeRect.height > 30 && badgeRect.bottom <= window.innerHeight + 1,
        badgeInsideSidebar: badgeRect.left >= sidebar.left - 1 && badgeRect.right <= sidebar.right + 1,
        networthText: br ? br.textContent.trim() : '',
        rowCount: rows.length, rowWidths: rowWidths, minRowWidth: rowWidths.length ? Math.min(...rowWidths) : 0,
        mainWidth: Math.round(main.width), clipping: clipping,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        editButtons: document.querySelectorAll('#dash-recent-tx-list button').length
      };
    `);
    check(`B11-01 ${vp.w}x${vp.h}: navigasi bawah mobile TIDAK tampil di desktop`, d.navDisplay === 'none', `display=${d.navDisplay}`);
    check(`B11-01 ${vp.w}x${vp.h}: kartu net worth sidebar terlihat & tidak terpotong`, d.badgeVisible === true && d.badgeInsideSidebar === true, JSON.stringify({ v: d.badgeVisible, in: d.badgeInsideSidebar, text: d.networthText }));
    check(`B11-04 ${vp.w}x${vp.h}: Recent Transactions lebar memadai & tidak terpotong`, d.rowCount > 0 && d.minRowWidth >= d.mainWidth * 0.5 && d.clipping === 0, JSON.stringify({ rows: d.rowCount, minLebar: d.minRowWidth, main: d.mainWidth, clip: d.clipping }));
    check(`B11-05 ${vp.w}x${vp.h}: tanpa overflow horizontal (desktop)`, d.overflow <= 1, `${d.overflow}px`);
  }

  /* ---------- MOBILE ---------- */
  for (const vp of [{ w: 390, h: 844 }, { w: 360, h: 640 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(500);
    await evaluate("window.app.navigateTo('dashboard'); return true;"); await sleep(700);
    const m = await evaluate(`
      const nav = document.querySelector('.mobile-nav');
      const navCs = nav ? getComputedStyle(nav) : null;
      const card = document.getElementById('mobile-networth-card');
      const cs = card ? getComputedStyle(card) : null;
      const val = document.getElementById('mobile-networth');
      const donut = document.getElementById('portfolio-donut-chart');
      const r = card ? card.getBoundingClientRect() : null;
      const rows = [...document.querySelectorAll('#dash-recent-tx-list .tx-item, #dash-recent-tx-list > div')];
      return {
        navVisible: navCs ? navCs.display !== 'none' : false,
        navItems: document.querySelectorAll('.mobile-nav-item').length,
        cardVisible: cs ? cs.display !== 'none' : false,
        cardTop: r ? Math.round(r.top) : -1,
        afterDonut: donut && card ? (donut.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 : false,
        samePage: !!(card && card.closest('#view-dashboard')),
        value: val ? val.textContent.trim() : '',
        bg: cs ? cs.backgroundImage + cs.backgroundColor : '',
        valueColor: val ? getComputedStyle(val).color : '',
        label: card ? (card.querySelector('.metric-label')||{}).textContent : '',
        desc: card ? (card.querySelector('.metric-sub')||{}).textContent : '',
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        clipped: r ? (r.right > window.innerWidth + 1 || r.left < -1) : false,
        rows: rows.length,
        rowClipped: rows.filter(x => { const b = x.getBoundingClientRect(); return b.right > window.innerWidth + 1; }).length
      };
    `);
    check(`B11-05 ${vp.w}x${vp.h}: navigasi mobile tetap tampil (6 item)`, m.navVisible === true && m.navItems === 6, JSON.stringify({ visible: m.navVisible, items: m.navItems }));
    check(`B11-02 ${vp.w}x${vp.h}: kartu net worth tampil di RINGKASAN, tepat setelah pie chart alokasi`,
      m.cardVisible === true && m.afterDonut === true && m.samePage === true && m.cardTop > 0,
      JSON.stringify({ visible: m.cardVisible, afterDonut: m.afterDonut, page: m.samePage, top: m.cardTop }));
    check(`B11-02 ${vp.w}x${vp.h}: label/deskripsi & nilai benar`, /TOTAL KEKAYAAN BERSIH/i.test(m.label) && /Kas \+ Nilai Investasi/.test(m.desc) && /Rp/.test(m.value), `${m.label} | ${m.desc} | ${m.value}`);
    check(`B11-02 ${vp.w}x${vp.h}: nilai > 0 → hijau + teks putih`, isGreen(m.bg) && m.valueColor === 'rgb(255, 255, 255)', `${m.bg.slice(0, 36)} / ${m.valueColor}`);
    check(`B11-05 ${vp.w}x${vp.h}: tanpa overflow & kartu/transaksi tidak terpotong`, m.overflow <= 1 && m.clipped === false && m.rowClipped === 0, JSON.stringify({ overflow: m.overflow, clip: m.clipped, rowClip: m.rowClipped }));
  }

  /* nilai <= 0 → merah (mobile) */
  await setVp(390, 844); await sleep(400);
  await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    window.financeStore.saveTransactions([{ id: 'e9', type: 'expense', title: 'Belanja besar', amount: 6000000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' }]);
    window.app.render();
    return true;
  `);
  await sleep(700);
  const neg = await evaluate(`
    const card = document.getElementById('mobile-networth-card');
    const val = document.getElementById('mobile-networth');
    return { bg: getComputedStyle(card).backgroundImage + getComputedStyle(card).backgroundColor, color: getComputedStyle(val).color, netWorth: window.financeStore.getNetWorth() };
  `);
  check('B11-02: nilai <= 0 → latar merah + teks putih', isRed(neg.bg) && neg.color === 'rgb(255, 255, 255)', `${neg.bg.slice(0, 36)} / ${neg.color} (netWorth=${neg.netWorth})`);
  await setVp(1280, 900); await sleep(400);
  const deskHidden = await evaluate("return getComputedStyle(document.getElementById('mobile-networth-card')).display;");
  check('B11-02: kartu net worth mobile tidak tampil di desktop (tanpa duplikasi)', deskHidden === 'none', `display=${deskHidden}`);

  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi Batch 11 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 11: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
