/** Verifikasi revisi UI/UX Cashflow (menu, Ringkasan, Pengeluaran, Pemasukan, Tabungan, Pengaturan, XLSX). */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = process.env.CF_URL || 'http://127.0.0.1:3000/';
const PORT = Number(process.env.CF_CDP_PORT || 9661);
const CHROME = process.env.CF_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = process.env.CF_OUT || path.join(process.cwd(), '.release', 'cashflow-verify');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail: String(detail || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`);
};

const profile = mkdtempSync(path.join(tmpdir(), 'cf-r2-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });

let page = null;
for (let i = 0; i < 60 && !page; i += 1) {
  try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ }
  if (!page) await sleep(250);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception');
});
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal');
  return r.result.value;
};

try {
  mkdirSync(OUT, { recursive: true });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) {
    ready = await evaluate('return !!(window.app && window.financeStore && window.cashflowDateRange && window.FinCharts);').catch(() => false);
    if (ready) break;
    await sleep(250);
  }
  check('aplikasi + modul termuat (app, store, dateRange, charts)', ready === true);

  // Seed: pengeluaran dalam & luar rentang, pemasukan, tabungan (investasi)
  await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    const first = today.slice(0, 7) + '-01';
    window.financeStore.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Belanja dalam rentang', amount: 11100, category: 'Konsumsi', date: first, wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Belanja luar rentang', amount: 99900, category: 'Konsumsi', date: '2025-03-10', wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji dalam rentang', amount: 22200, category: 'Gaji', date: today, wallet: 'Bank', note: '' }
    ]);
    if (window.financeStore.saveInvestments) {
      window.financeStore.saveInvestments([
        { id: 'inv1', name: 'Dana Darurat', code: 'DD', category: 'Dana Darurat', buyPrice: 500000, currentPrice: 500000, currentValue: 500000, units: 1, unitName: 'unit', multiplier: 1, dateBought: first, notes: 'Tabungan uji', profitLoss: 0, profitLossPercent: 0 },
        { id: 'inv2', name: 'Emas', code: 'EMAS', category: 'Emas', buyPrice: 300000, currentPrice: 300000, currentValue: 300000, units: 1, unitName: 'gram', multiplier: 1, dateBought: today, notes: 'Tabungan uji 2', profitLoss: 0, profitLossPercent: 0 }
      ]);
    }
    window.app.render();
    return true;
  `);
  await sleep(600);

  /* --- 1. NAVIGASI --- */
  const nav = await evaluate(`
    const labels = [...document.querySelectorAll('.nav-item span, .mobile-nav-item span')].map(s => s.textContent.trim());
    return { labels: labels, body: document.body.innerText.replace(/\\s+/g,' ') };
  `);
  check('menu "Pengeluaran" ada', nav.labels.includes('Pengeluaran'), JSON.stringify(nav.labels.slice(0, 8)));
  check('menu "Pemasukan" ada', nav.labels.includes('Pemasukan'));
  check('menu "Tabungan" ada', nav.labels.includes('Tabungan'));
  check('menu lama tidak ada', !nav.labels.some((l) => /Pengeluaran Harian|Arus Kas|Portofolio Investasi/.test(l)));

  /* --- 2. RINGKASAN --- */
  await evaluate("window.app.navigateTo('dashboard'); return true;");
  await sleep(700);
  const dash = await evaluate(`
    const text = document.body.innerText.replace(/\\s+/g,' ');
    const piggy = [...document.querySelectorAll('.metric-icon-wrap svg')].length;
    return {
      hasMonthSelect: !!document.getElementById('dash-month-select'),
      hasYearSelect: !!document.getElementById('dash-year-select'),
      hasRangeBtn: !!document.getElementById('dash-range-open'),
      range: window.cashflowDateRange.get(),
      text: text,
      icons: piggy,
      piggy: [...document.querySelectorAll('.metric-icon-wrap svg')].some(s => (s.innerHTML || '').includes('M4 19h16')),
      expenseVal: (document.getElementById('dash-total-expense')||{}).textContent || '',
      sub: document.getElementById('desktop-page-desc') ? document.getElementById('desktop-page-desc').textContent.trim() : ''
    };
  `);
  const pad = (n) => String(n).padStart(2, '0');
  const nowIso = new Date();
  const todayIso = `${nowIso.getFullYear()}-${pad(nowIso.getMonth() + 1)}-${pad(nowIso.getDate())}`;
  check('filter Bulan/Tahun lama dihapus', dash.hasMonthSelect === false && dash.hasYearSelect === false);
  check('tombol Rentang Data ada di Ringkasan', dash.hasRangeBtn === true);
  check('default rentang = 1 bulan ini → hari ini', dash.range.from === todayIso.slice(0, 7) + '-01' && dash.range.to === todayIso, JSON.stringify(dash.range));
  check('subtitle Ringkasan sesuai', dash.sub === 'Pantau Cash Flow, Pengeluaran Harian, dan Pertumbuhan Tabungan', dash.sub);
  check('kartu "TOTAL TABUNGAN"', /TOTAL TABUNGAN/.test(dash.text));
  check('teks "Tingkatkan Terus Tabungan"', /Tingkatkan Terus Tabungan/.test(dash.text));
  check('teks "Bedakan Kebutuhan dan Keinginan"', /Bedakan Kebutuhan dan Keinginan/.test(dash.text));
  check('teks "Tingkatkan Skill dan Tambah Pemasukan"', /Tingkatkan Skill dan Tambah Pemasukan/.test(dash.text));
  check('ikon celengan (SVG) pada kartu tabungan', dash.piggy === true, `${dash.icons} ikon svg`);
  check('metrik Ringkasan mengikuti rentang (transaksi 2025 tidak dihitung)', !/99\.900/.test(dash.expenseVal), dash.expenseVal);

  // Tombol Rentang Data Ringkasan membuka modal
  await evaluate("document.getElementById('dash-range-open').click(); return true;");
  await sleep(500);
  const modalFromDash = await evaluate("return document.getElementById('range-modal').classList.contains('active');");
  check('tombol Rentang Data Ringkasan membuka modal kalender', modalFromDash === true);
  const centered = await evaluate("return getComputedStyle(document.getElementById('range-from')).textAlign;");
  check('input From/To rata tengah di modal', centered === 'center', centered);
  await evaluate("document.getElementById('range-close').click(); return true;");
  await sleep(300);

  /* --- 3. PENGELUARAN & 4. PEMASUKAN --- */
  for (const [view, title, sub, accent] of [
    ['expenses', 'Pengeluaran', 'Jaga Pengeluaran dan Capai Target Tabungan', 'expense'],
    ['income', 'Pemasukan', 'Tingkatkan Pendapatan dan Bangun Impian', 'income']
  ]) {
    await evaluate(`window.app.navigateTo('${view}'); return true;`);
    await sleep(600);
    const v = await evaluate(`
      return {
        title: (document.getElementById('desktop-page-title')||{}).textContent || '',
        sub: (document.getElementById('desktop-page-desc')||{}).textContent || '',
        hasForm: !!document.querySelector('#view-${view} .tx-list, #view-${view} table, #view-${view} .empty') || !!document.getElementById('fab-btn'),
        rows: document.querySelectorAll('#view-${view} table tbody tr, #view-${view} .tx-item').length
      };
    `);
    check(`${view}: judul "${title}"`, v.title === title, v.title);
    check(`${view}: subtitle "${sub}"`, v.sub === sub, v.sub);
    check(`${view}: fungsi form/daftar tetap ada`, v.hasForm === true);
  }

  /* --- 5. TABUNGAN --- */
  await evaluate("window.app.navigateTo('portfolio'); return true;");
  await sleep(800);
  const port = await evaluate(`
    const text = document.body.innerText.replace(/\\s+/g,' ');
    const heads = [...document.querySelectorAll('.invest-table thead th')].map(th => th.textContent.trim());
    const cards = document.querySelectorAll('#view-portfolio .metric-card').length;
    const canvas = document.getElementById('savings-history-chart');
    const empty = document.getElementById('savings-history-empty');
    return {
      title: (document.getElementById('desktop-page-title')||{}).textContent || '',
      sub: (document.getElementById('desktop-page-desc')||{}).textContent || '',
      heads: heads, cards: cards,
      hasCanvas: !!canvas, canvasVisible: canvas ? getComputedStyle(canvas).display !== 'none' : false,
      emptyHidden: empty ? empty.hidden : null,
      total: (document.getElementById('port-total-value')||{}).textContent || '',
      rows: document.querySelectorAll('#portfolio-table-body tr').length,
      text: text
    };
  `);
  check('Tabungan: judul "Tabungan"', port.title === 'Tabungan', port.title);
  check('Tabungan: subtitle sesuai', port.sub === 'Langkah Kecil Menabung dan Hasil Besar di Masa Depan', port.sub);
  check('Tabungan: hanya SATU kartu ringkasan', port.cards === 1, `${port.cards} kartu`);
  check('Tabungan: "Total Tabungan Sekarang"', /total tabungan sekarang/i.test(port.text), port.text.slice(0, 80));
  check('Tabungan: grafik histori ada & tampil', port.hasCanvas === true && port.canvasVisible === true);
  check('Tabungan: header tabel 4 kolom sesuai', port.heads.join('|') === 'Aset / Kode|Kategori|Nominal Date|Aksi', port.heads.join('|'));
  check('Tabungan: kolom lama dihapus dari tabel', !port.heads.some((h) => /Jumlah Unit|Harga Beli|Harga Terkini|Nilai Pasar|Untung/i.test(h)));
  check('Tabungan: baris tabel terisi data nyata', port.rows >= 1, `${port.rows} baris`);
  check('Tabungan: total tabungan terisi', /Rp/.test(port.total), port.total);
  check('Tabungan: kolom Nominal Date memuat nominal & tanggal', /Rp/.test(port.text) && /\d{4}-\d{2}-\d{2}/.test(port.text));

  /* --- 6. PENGATURAN --- */
  await evaluate("window.app.navigateTo('settings'); return true;");
  await sleep(700);
  const set = await evaluate(`
    const text = document.body.innerText.replace(/\\s+/g,' ');
    const strongs = [...document.querySelectorAll('strong')].map(s => s.textContent.trim());
    return {
      sub: (document.getElementById('desktop-page-desc')||{}).textContent || '',
      rangeLabelExists: !!document.getElementById('range-label'),
      budgetLabel: /Batas Anggaran/.test(text) && !/Batas Anggaran \\(Budget Limit\\)/.test(text),
      desc1: /Pilih Rentang Data lalu Ekspor ke Excel/.test(text),
      desc2: /Jika tidak ada filter yang dipilih, yang diekspor adalah Bulan Berjalan/.test(text),
      boldExcel: strongs.includes('Excel'),
      boldBulan: strongs.some(s => /Bulan Berjalan/.test(s)),
      hasXlsxBtn: !!document.querySelector('button[onclick*="cashflowXlsx"]'),
      csv: /Ekspor Transaksi ke CSV/.test(text),
      json: /Download Backup JSON|Restore Backup JSON/.test(text)
    };
  `);
  check('Pengaturan: subtitle kapitalisasi sesuai', set.sub === 'Kelola Batas Anggaran Belanja Harian, Ekspor ke Excel, dan Ganti Kata Sandi', set.sub);
  check('Pengaturan: label rentang di samping tombol dihapus', set.rangeLabelExists === false);
  check('Pengaturan: label "Batas Anggaran"', set.budgetLabel === true);
  check('Pengaturan: deskripsi ekspor 2 baris sesuai', set.desc1 && set.desc2);
  check('Pengaturan: bold "Excel" & "Bulan Berjalan"', set.boldExcel && set.boldBulan);
  check('Pengaturan: ekspor XLSX tersedia, CSV/JSON tidak', set.hasXlsxBtn === true && set.csv === false && set.json === false);

  /* --- 7. FORM RP NABUNG (tanpa spinner) --- */
  const form = await evaluate(`
    window.app.openInvestModal ? window.app.openInvestModal() : null;
    await new Promise(r => setTimeout(r, 400));
    const input = document.getElementById('invest-input-buyprice');
    const cs = input ? getComputedStyle(input) : null;
    const state = { type: input ? input.type : '', inputMode: input ? input.getAttribute('inputmode') : '', appearance: cs ? (cs.appearance || cs.webkitAppearance || '') : '', hasCategory: !!document.getElementById('invest-input-category'), hasDate: !!document.getElementById('invest-input-date') };
    if (input) { input.value = ''; input.value = '150000'; state.valueAccepted = input.value; }
    return state;
  `);
  check('Rp Nabung: input nominal bukan type=number (spinner hilang)', form.type === 'text' && !/number/.test(form.appearance), JSON.stringify(form));
  check('Rp Nabung: inputmode numerik', form.inputMode === 'numeric', form.inputMode);
  check('Rp Nabung: nominal dapat diketik manual', form.valueAccepted === '150000');
  check('Rp Nabung: field kategori & tanggal tetap ada', form.hasCategory && form.hasDate, JSON.stringify(form));

  /* --- 8. EXPORT XLSX termasuk Tabungan --- */
  const captured = await evaluate(`
    return await new Promise((resolve) => {
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        const reader = new FileReader();
        reader.onload = () => { URL.createObjectURL = realCreate; const bytes = Array.from(new Uint8Array(reader.result)); resolve({ name: window.__lastName || '', size: bytes.length, b64: btoa(String.fromCharCode(...bytes)) }); };
        reader.readAsArrayBuffer(blob);
        return 'blob:uji';
      };
      const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { window.__lastName = this.download; };
      window.cashflowXlsx.exportTransactions();
      setTimeout(() => { HTMLAnchorElement.prototype.click = realClick; }, 600);
    });
  `);
  check('ekspor menghasilkan .xlsx', /^Cashflow_Transaksi_.*\.xlsx$/.test(captured.name), captured.name);
  writeFileSync(path.join(OUT, 'r2-export.xlsx'), Buffer.from(captured.b64, 'base64'));
  console.log(`  (berkas ekspor: ${path.join(OUT, 'r2-export.xlsx')})`);

  /* --- Responsif --- */
  const desktopOverflow = await evaluate('return document.documentElement.scrollWidth - window.innerWidth;');
  check('desktop 1280 tanpa overflow', desktopOverflow <= 1, `${desktopOverflow}px`);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  const mobileOverflow = await evaluate('return document.documentElement.scrollWidth - window.innerWidth;');
  check('mobile 390 tanpa overflow', mobileOverflow <= 1, `${mobileOverflow}px`);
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
console.log(`\n=== HASIL REVISI R2: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.name} (${item.detail})`);
process.exit(passed === results.length ? 0 : 1);
