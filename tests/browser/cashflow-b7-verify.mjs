/** Verifikasi Batch 7 (A–E) di browser nyata. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = process.env.CF_URL || 'http://127.0.0.1:3000/';
const PORT = Number(process.env.CF_CDP_PORT || 9701);
const CHROME = process.env.CF_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b7-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception'); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

const isGreen = (c) => /rgb\(16, 185, 129\)|rgb\(5, 150, 105\)|rgb\(4, 120, 87\)/.test(c);
const isRed = (c) => /rgb\(239, 68, 68\)|rgb\(190, 18, 60\)|rgb\(225, 29, 72\)|rgb\(153, 27, 27\)/.test(c);

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  /* A+B: kondisi > 0 (hijau) */
  await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    window.financeStore.saveTransactions([{ id: 'p1', type: 'income', title: 'Uji positif', amount: 9000000, category: 'Gaji', date: today, wallet: 'Bank', note: '' }]);
    window.financeStore.saveInvestments([]);
    window.app.render();
    return true;
  `);
  await sleep(700);
  const pos = await evaluate(`
    const badge = document.getElementById('networth-badge');
    const card = document.getElementById('dash-netflow-card');
    const badgeVal = document.getElementById('sidebar-networth');
    const cardVal = document.getElementById('dash-net-cashflow');
    return {
      netWorth: window.financeStore.getNetWorth(),
      badgeBg: getComputedStyle(badge).backgroundImage + '|' + getComputedStyle(badge).backgroundColor,
      badgeColor: getComputedStyle(badgeVal).color,
      badgeLabelColor: getComputedStyle(badge.querySelector('.text-xs')).color,
      cardBg: getComputedStyle(card).backgroundImage + '|' + getComputedStyle(card).backgroundColor,
      cardColor: getComputedStyle(cardVal).color,
      cardLabelColor: getComputedStyle(card.querySelector('.metric-label')).color,
      cardSubColor: getComputedStyle(card.querySelector('.metric-sub')).color
    };
  `);
  check('A: net worth > 0 → latar HIJAU', isGreen(pos.badgeBg), pos.badgeBg.slice(0, 80));
  check('A: teks kartu net worth PUTIH', pos.badgeColor === 'rgb(255, 255, 255)' && pos.badgeLabelColor === 'rgb(255, 255, 255)', `${pos.badgeColor} / ${pos.badgeLabelColor}`);
  check('B: arus kas bersih > 0 → latar HIJAU', isGreen(pos.cardBg), pos.cardBg.slice(0, 80));
  check('B: teks kartu arus kas PUTIH', pos.cardColor === 'rgb(255, 255, 255)' && pos.cardLabelColor === 'rgb(255, 255, 255)' && pos.cardSubColor === 'rgb(255, 255, 255)', `${pos.cardColor}/${pos.cardLabelColor}/${pos.cardSubColor}`);

  /* A+B: kondisi <= 0 (merah) */
  await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    window.financeStore.saveTransactions([
      { id: 'n1', type: 'expense', title: 'Uji negatif', amount: 5000000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' }
    ]);
    window.app.render();
    return true;
  `);
  await sleep(700);
  const neg = await evaluate(`
    const badge = document.getElementById('networth-badge');
    const card = document.getElementById('dash-netflow-card');
    return {
      netWorth: window.financeStore.getNetWorth(),
      badgeBg: getComputedStyle(badge).backgroundImage + '|' + getComputedStyle(badge).backgroundColor,
      cardBg: getComputedStyle(card).backgroundImage + '|' + getComputedStyle(card).backgroundColor,
      cardColor: getComputedStyle(document.getElementById('dash-net-cashflow')).color
    };
  `);
  check('A: net worth <= 0 → latar MERAH', isRed(neg.badgeBg), `${neg.badgeBg.slice(0, 70)} (netWorth=${neg.netWorth})`);
  check('B: arus kas <= 0 → latar MERAH', isRed(neg.cardBg), neg.cardBg.slice(0, 70));
  check('B: teks tetap PUTIH saat merah', neg.cardColor === 'rgb(255, 255, 255)', neg.cardColor);

  /* C: halaman Pemasukan */
  await evaluate("window.app.navigateTo('income'); return true;");
  await sleep(900);
  const inc = await evaluate(`
    const cards = document.querySelectorAll('#view-income .metric-card').length;
    const text = document.getElementById('view-income').innerText;
    const canvas = document.getElementById('income-savings-chart');
    return {
      cards: cards,
      netInflow: /Net Cash Inflow/.test(text),
      savingsRate: /Tingkat Tabungan \\(Savings\\)/.test(text),
      helper: /Akumulasi pemasukan aktif/.test(text),
      totalCard: /total pemasukan/i.test(text),
      list: !!document.getElementById('income-list-container'),
      listLabel: /Daftar Sumber Pemasukan/.test(text),
      chart: !!canvas,
      chartVisible: canvas ? getComputedStyle(canvas).display !== 'none' : false
    };
  `);
  check('C1: kartu Net Cash Inflow & Savings Rate dihapus', inc.netInflow === false && inc.savingsRate === false, JSON.stringify(inc));
  check('C: hanya SATU kartu ringkasan di halaman Pemasukan', inc.cards === 1, `${inc.cards} kartu`);
  check('C2: kartu Total Pemasukan tetap ada', inc.totalCard === true && inc.cards === 1, `cards=${inc.cards}`);
  check('C2: helper "Akumulasi pemasukan aktif" dihapus', inc.helper === false);
  check('C: Daftar Sumber Pemasukan tetap ada', inc.list === true && inc.listLabel === true);
  check('C: grafik Histori Menabung tetap ada', inc.chart === true);

  /* D: halaman Tabungan */
  await evaluate("window.app.navigateTo('portfolio'); return true;");
  await sleep(900);
  const port = await evaluate(`
    const card = [...document.querySelectorAll('#view-portfolio .metric-card')].find(c => /TABUNGAN/i.test(c.innerText));
    const label = card ? card.querySelector('.metric-label').textContent.trim() : '';
    const icon = card ? card.querySelector('.metric-icon-wrap').innerHTML : '';
    return {
      cards: [...document.querySelectorAll('#view-portfolio .metric-card')].filter(c => /TABUNGAN/i.test(c.innerText) && c.querySelector('.metric-label') && /NOMINAL TABUNGAN/i.test(c.querySelector('.metric-label').textContent)).length,
      totalCards: document.querySelectorAll('#view-portfolio .metric-card').length,
      networthCard: !!document.getElementById('mobile-networth-card'),
      networthHiddenDesktop: document.getElementById('mobile-networth-card') ? getComputedStyle(document.getElementById('mobile-networth-card')).display === 'none' : null,
      label: label, piggy: /M4 19h16/.test(icon),
      value: (document.getElementById('port-total-value')||{}).textContent || '',
      text: document.getElementById('view-portfolio').innerText
    };
  `);
  check('D1: judul kartu "TOTAL NOMINAL TABUNGAN"', /TOTAL NOMINAL TABUNGAN/i.test(port.label) || /TOTAL NOMINAL TABUNGAN/i.test(port.text), port.label);
  check('D2: ikon celengan pada kartu Tabungan', port.piggy === true);
  check('D: nilai tabungan tetap tampil', /Rp/.test(port.value), port.value);
  check('D: tepat satu kartu ringkasan tabungan (+ kartu net worth mobile dari Batch 10)', port.cards === 1 && port.networthCard === true, `kartu ringkasan=${port.cards}, total=${port.totalCards}, networth=${port.networthCard}`);

  /* E: halaman Laporan */
  await evaluate("window.app.navigateTo('reports'); return true;");
  await sleep(900);
  const rep = await evaluate(`
    const text = document.getElementById('view-reports').innerText.replace(/\\s+/g,' ');
    const strongs = [...document.querySelectorAll('#view-reports strong')].map(s => s.textContent.trim());
    const pct = document.querySelector('#view-reports .pct-muted');
    const parent = pct ? pct.closest('.font-bold') : null;
    return {
      sub: (document.getElementById('desktop-page-desc')||{}).textContent || '',
      s1: /Persentase Penghasilan yang Tidak Habis Dibelanjakan\\./.test(text),
      s2: /Target Sehat: Minimal 20%/.test(text),
      s3: /Beban Pengeluaran Terhadap Total Pemasukan\\./.test(text),
      s4: /Idealnya: Di Bawah 60%/.test(text),
      bold20: strongs.includes('Minimal 20%'), bold60: strongs.includes('Di Bawah 60%'),
      hasPct: !!pct,
      pctFont: pct ? parseFloat(getComputedStyle(pct).fontSize) : 0,
      parentFont: parent ? parseFloat(getComputedStyle(parent).fontSize) : 0,
      pctColor: pct ? getComputedStyle(pct).color : '',
      amountBold: parent ? getComputedStyle(parent).fontWeight : ''
    };
  `);
  check('E1: subtitle laporan sesuai', rep.sub === 'Evaluasi Kebiasaan Finansial dan Diversifikasi Kekayaan', rep.sub);
  check('E2: helper rasio tabungan (2 bagian + bold "Minimal 20%")', rep.s1 && rep.s2 && rep.bold20 === true, JSON.stringify([rep.s1, rep.s2, rep.bold20]));
  check('E3: helper rasio pengeluaran (2 bagian + bold "Di Bawah 60%")', rep.s3 && rep.s4 && rep.bold60 === true, JSON.stringify([rep.s3, rep.s4, rep.bold60]));
  check('E4: persentase memakai .pct-muted (lebih kecil)', rep.hasPct === true && rep.pctFont < rep.parentFont, `${rep.pctFont} vs ${rep.parentFont}`);
  check('E4: warna persentase muted (bukan hitam)', rep.pctColor !== 'rgb(0, 0, 0)' && rep.pctColor !== 'rgb(15, 23, 42)', rep.pctColor);
  check('E4: nominal tetap bold', Number(rep.amountBold) >= 700, rep.amountBold);

  /* Responsif + konsol */
  const dOverflow = await evaluate('return document.documentElement.scrollWidth - window.innerWidth;');
  check('desktop tanpa overflow', dOverflow <= 1, `${dOverflow}px`);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  const mOverflow = await evaluate('return document.documentElement.scrollWidth - window.innerWidth;');
  check('mobile 390 tanpa overflow', mOverflow <= 1, `${mOverflow}px`);
  await send('Emulation.clearDeviceMetricsOverride');
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 7: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
