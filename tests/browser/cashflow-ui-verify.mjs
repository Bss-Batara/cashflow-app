/**
 * tools/cashflow-ui-verify.mjs — VERIFIKASI REVISI UI BOS pada repositori target
 * `D:\2026\24_CLOUDE\7_Cashflow-app` (read-only terhadap repo: hanya menguji lewat browser).
 *
 * Menguji: label refresh, judul/subjudul Pengaturan, pesan motivasi, tombol duplikat
 * tersembunyi, label bulan tanpa tanda kurung, form Ganti Password (collapsible +
 * show/hide), ekspor .xlsx dengan filter, responsif desktop & mobile, tanpa exception.
 *
 * Ekspor .xlsx ditangkap byte-nya dan divalidasi terpisah dengan openpyxl.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = process.env.CF_URL || 'http://127.0.0.1:3000/';
const CDP_PORT = Number(process.env.CF_CDP_PORT || 9611);
const CHROME = process.env.CF_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT_DIR = process.env.CF_OUT || path.join(process.cwd(), '.release', 'cashflow-verify');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`);
}

/* ------------------------------- browser -------------------------------- */

const profile = mkdtempSync(path.join(tmpdir(), 'cf-verify-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu',
  '--hide-scrollbars', '--window-size=1280,900', 'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });

async function findPage() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* belum siap */ }
    await sleep(250);
  }
  throw new Error('halaman CDP tidak ditemukan');
}

const page = await findPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let id = 1;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const request = pending.get(message.id);
    pending.delete(message.id);
    message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result);
    return;
  }
  if (message.method === 'Runtime.exceptionThrown') {
    errors.push(message.params.exceptionDetails?.exception?.description || 'exception');
  }
});

const send = (method, params = {}) => {
  const requestId = id++;
  ws.send(JSON.stringify({ id: requestId, method, params }));
  return new Promise((resolve, reject) => pending.set(requestId, { resolve, reject }));
};
const evaluate = async (expression) => {
  const response = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true
  });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || 'eval gagal');
  return response.result.value;
};

/* --------------------------------- uji ---------------------------------- */

try {
  mkdirSync(OUT_DIR, { recursive: true });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  await sleep(2500);

  // Tunggu aplikasi benar-benar siap (bukan jeda tetap) sebelum menilai.
  let siap = false;
  for (let i = 0; i < 40; i += 1) {
    siap = await evaluate('return !!(window.app && window.financeStore && window.cashflowXlsx);').catch(() => false);
    if (siap) break;
    await sleep(250);
  }
  check('aplikasi termuat', siap === true);
  check('modul ekspor termuat', await evaluate('return !!window.cashflowXlsx && typeof window.cashflowXlsx.exportTransactions === "function";'));

  // Seed data lintas bulan untuk menguji filter ekspor.
  await evaluate(`
    window.financeStore.saveTransactions([
      { id: 'v1', type: 'expense', title: 'Uji November A', amount: 11100, category: 'Konsumsi', date: '2026-11-05', wallet: 'Tunai', note: '' },
      { id: 'v2', type: 'income',  title: 'Uji November B', amount: 22200, category: 'Gaji',     date: '2026-11-20', wallet: 'Bank',  note: 'catatan' },
      { id: 'v3', type: 'expense', title: 'Uji Oktober',    amount: 33300, category: 'Transport', date: '2026-10-02', wallet: 'Tunai', note: '' },
      { id: 'v4', type: 'expense', title: 'Uji 2025',       amount: 44400, category: 'Lainnya',   date: '2025-12-31', wallet: 'Tunai', note: '' }
    ]);
    if (window.cashflowXlsx.populateYears) window.cashflowXlsx.populateYears();
    window.app.navigateTo('settings');
    return true;
  `);
  await sleep(900);

  /* P2 — label refresh dari server */
  const refreshLabel = await evaluate(`
    const buttons = [...document.querySelectorAll('button')];
    const node = buttons.find(b => /Muat Ulang/i.test(b.textContent));
    return node ? node.textContent.trim() : '';
  `);
  check('P2: label tombol "Muat Ulang dari Server"', refreshLabel === 'Muat Ulang dari Server', refreshLabel);
  check('P2: tidak ada lagi kata "Spreadsheet" pada tombol refresh', !/Spreadsheet/i.test(refreshLabel), refreshLabel);
  check('P2: masih ada tombol "Muat Ulang dari Spreadsheet"', refreshLabel.includes('Muat Ulang dari Spreadsheet') === false);

  /* P3 — judul Ekspor Data + tombol xlsx */
  const exportUi = await evaluate(`
    const text = document.body.innerText;
    return {
      judulLama: text.includes('Backup, Ekspor & Reset Data'),
      judulBaru: text.includes('Ekspor Data'),
      tombolXlsx: !!document.querySelector('button[onclick*="cashflowXlsx"]'),
      filterBulan: !!document.getElementById('export-month'),
      filterTahun: !!document.getElementById('export-year'),
      filterDari: !!document.getElementById('export-from'),
      filterSampai: !!document.getElementById('export-to'),
      tombolReset: /Reset Data|resetData\\(\\)/.test(text)
    };
  `);
  check('P3: judul lama "Backup, Ekspor & Reset Data" hilang', exportUi.judulLama === false);
  check('P3: judul baru "Ekspor Data" tampil', exportUi.judulBaru === true);
  check('P3: tombol ekspor Excel (.xlsx) tersedia', exportUi.tombolXlsx === true);
  check('P3: filter bulan/tahun/dari/sampai tersedia',
    exportUi.filterBulan && exportUi.filterTahun && exportUi.filterDari && exportUi.filterSampai, JSON.stringify(exportUi));

  /* P4 — pesan motivasi + "Masuk sebagai" */
  const akun = await evaluate(`
    const text = document.body.innerText;
    return {
      masukSebagai: /Masuk sebagai/.test(text),
      motivasi: /kebebasan finansial|kesadaran/i.test(text),
      teksLogoutLama: /Keluar akan menghapus token sesi/i.test(text)
    };
  `);
  check('P4: "Masuk sebagai" tetap ada', akun.masukSebagai === true);
  check('P4: pesan motivasi finansial tampil', akun.motivasi === true);
  check('P4: teks penjelasan logout lama sudah diganti', akun.teksLogoutLama === false);

  /* P5/P6/P7 — tombol duplikat tersembunyi, kontrol utama tetap ada */
  const tombol = await evaluate(`
    const visible = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).display !== 'none';
    const dupKeluar = [...document.querySelectorAll('.btn-rp-keluar')].filter(b => b.textContent.includes('+ Rp Keluar'));
    const dupMasuk = [...document.querySelectorAll('.btn-rp-masuk')].filter(b => b.textContent.includes('+ Rp Masuk'));
    const dupNabung = [...document.querySelectorAll('.btn-rp-nabung')].filter(b => b.textContent.includes('+ Rp Nabung'));
    const fab = document.getElementById('fab-btn');
    return {
      dupKeluarVisible: dupKeluar.filter(visible).length,
      dupMasukVisible: dupMasuk.filter(visible).length,
      dupNabungVisible: dupNabung.filter(visible).length,
      dupCount: [dupKeluar.length, dupMasuk.length, dupNabung.length],
      handlerUtuh: dupKeluar.every(b => typeof b.getAttribute('onclick') === 'string' && b.getAttribute('onclick').includes('openTxModal')),
      fabAda: !!fab
    };
  `);
  check('P5: tombol duplikat "+ Rp Keluar" tersembunyi', tombol.dupKeluarVisible === 0, JSON.stringify(tombol));
  check('P6: tombol duplikat "+ Rp Masuk" tersembunyi', tombol.dupMasukVisible === 0);
  check('P7: tombol duplikat "+ Rp Nabung" tersembunyi', tombol.dupNabungVisible === 0);
  check('P5/P6/P7: handler onclick tetap utuh (tidak dihapus)', tombol.handlerUtuh === true);
  check('P5/P6/P7: kontrol utama (FAB) tetap ada', tombol.fabAda === true);

  /* P8 — label bulan tanpa tanda kurung */
  await evaluate("window.app.navigateTo('dashboard'); return true;");
  await sleep(700);
  const bulan = await evaluate(`
    const nodes = ['dash-month-income','dash-month-expense','dash-month-net','dash-month-portfolio']
      .map(id => document.getElementById(id)).filter(Boolean);
    return { labels: nodes.map(n => n.textContent.trim()), adaKurung: nodes.some(n => /\\(|\\)/.test(n.textContent)) };
  `);
  check('P8: label bulan tanpa tanda kurung', bulan.adaKurung === false, JSON.stringify(bulan.labels));
  check('P8: label bulan tetap berisi nama bulan', bulan.labels.some(l => l.length > 2), JSON.stringify(bulan.labels));

  /* P9 — judul & subjudul Pengaturan */
  await evaluate("window.app.navigateTo('settings'); return true;");
  await sleep(700);
  const judul = await evaluate(`
    return {
      title: (document.getElementById('desktop-page-title') || {}).textContent || '',
      desc: (document.getElementById('desktop-page-desc') || {}).textContent || '',
      mobile: (document.getElementById('mobile-header-subtitle') || {}).textContent || ''
    };
  `);
  check('P9: judul "Pengaturan & Ekspor Data"', judul.title === 'Pengaturan & Ekspor Data', judul.title);
  check('P9: subjudul menyebut anggaran, Excel, dan kata sandi',
    /anggaran/i.test(judul.desc) && /excel/i.test(judul.desc) && /sandi/i.test(judul.desc), judul.desc);

  /* P1 — Ganti Password collapsible + show/hide */
  const pwAwal = await evaluate(`
    const panel = document.getElementById('cf-pw-panel');
    const toggle = document.getElementById('cf-pw-toggle');
    return {
      panelAda: !!panel, toggleAda: !!toggle,
      panelTersembunyi: panel ? panel.hidden === true : false,
      toggleLabel: toggle ? toggle.textContent.trim() : '',
      aria: toggle ? toggle.getAttribute('aria-expanded') : ''
    };
  `);
  check('P1: tombol "Ganti Password" ada', pwAwal.toggleAda && /Ganti Password/i.test(pwAwal.toggleLabel), pwAwal.toggleLabel);
  check('P1: form password tersembunyi secara default', pwAwal.panelTersembunyi === true);
  check('P1: aria-expanded=false saat tertutup', pwAwal.aria === 'false', pwAwal.aria);

  await evaluate("document.getElementById('cf-pw-toggle').click(); return true;");
  await sleep(400);
  const pwTerbuka = await evaluate(`
    const panel = document.getElementById('cf-pw-panel');
    return {
      terlihat: panel.hidden === false && panel.offsetParent !== null,
      aria: document.getElementById('cf-pw-toggle').getAttribute('aria-expanded'),
      fields: ['cf-pw-current','cf-pw-new','cf-pw-confirm'].every(id => !!document.getElementById(id)),
      labelSimpan: [...document.querySelectorAll('#cf-change-password button')].some(b => /Simpan Password/i.test(b.textContent))
    };
  `);
  check('P1: form tampil setelah tombol ditekan', pwTerbuka.terlihat === true);
  check('P1: aria-expanded=true saat terbuka', pwTerbuka.aria === 'true');
  check('P1: tiga field (saat ini/baru/ulangi) tersedia', pwTerbuka.fields === true);
  check('P1: tombol "Simpan Password" ada', pwTerbuka.labelSimpan === true);

  // show/hide password: nilai tidak boleh hilang
  const pwToggle = await evaluate(`
    const input = document.getElementById('cf-pw-current');
    input.value = 'Rahasia123';
    const btn = document.querySelector('.pw-toggle[data-pw-target="cf-pw-current"]');
    btn.click();
    const setelah = { type: input.type, value: input.value, pressed: btn.getAttribute('aria-pressed') };
    btn.click();
    return { setelahTampil: setelah, akhir: { type: input.type, value: input.value, pressed: btn.getAttribute('aria-pressed') } };
  `);
  check('P1: ikon mata mengubah type menjadi text', pwToggle.setelahTampil.type === 'text', JSON.stringify(pwToggle.setelahTampil));
  check('P1: nilai input TIDAK hilang saat toggle', pwToggle.setelahTampil.value === 'Rahasia123');
  check('P1: klik kedua mengembalikan ke password', pwToggle.akhir.type === 'password' && pwToggle.akhir.value === 'Rahasia123');

  const ukuran = await evaluate(`
    const btn = document.querySelector('.pw-toggle[data-pw-target="cf-pw-current"]');
    const r = btn.getBoundingClientRect();
    const input = document.getElementById('cf-pw-current');
    return { w: Math.round(r.width), h: Math.round(r.height), inputPadding: getComputedStyle(input).paddingRight };
  `);
  check('P1: ikon mata nyaman disentuh (>=40px)', ukuran.w >= 40 && ukuran.h >= 40, JSON.stringify(ukuran));

  /* P3 — ekspor xlsx: filter benar + berkas ditangkap untuk validasi */
  const filterUji = await evaluate(`
    const rows = window.financeStore.getTransactions();
    const x = window.cashflowXlsx;
    return {
      bulanNov: x.filterTransactions(rows, { month: '2026-11' }).rows.length,
      tahun2026: x.filterTransactions(rows, { year: '2026' }).rows.length,
      rentang: x.filterTransactions(rows, { from: '2026-11-01', to: '2026-11-30' }).rows.length,
      defaultBulan: x.filterTransactions(rows, {}).mode
    };
  `);
  check('P3: filter bulan November = 2 transaksi', filterUji.bulanNov === 2, JSON.stringify(filterUji));
  check('P3: filter tahun 2026 = 3 transaksi', filterUji.tahun2026 === 3, String(filterUji.tahun2026));
  check('P3: filter rentang 1-30 Nov = 2 transaksi', filterUji.rentang === 2, String(filterUji.rentang));
  check('P3: default tanpa filter = bulan berjalan', filterUji.defaultBulan === 'default-month', filterUji.defaultBulan);

  // Tangkap berkas .xlsx hasil ekspor nyata (lewat jalur UI)
  const captured = await evaluate(`
    return await new Promise((resolve) => {
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        const reader = new FileReader();
        reader.onload = () => {
          URL.createObjectURL = realCreate;
          const bytes = Array.from(new Uint8Array(reader.result));
          resolve({ name: window.__lastName || '', size: bytes.length, b64: btoa(String.fromCharCode(...bytes)) });
        };
        reader.readAsArrayBuffer(blob);
        return 'blob:uji';
      };
      const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { window.__lastName = this.download; };
      document.getElementById('export-month').value = '2026-11';
      document.getElementById('export-year').value = '';
      document.getElementById('export-from').value = '';
      document.getElementById('export-to').value = '';
      window.cashflowXlsx.exportTransactions();
      setTimeout(() => { HTMLAnchorElement.prototype.click = realClick; }, 500);
    });
  `);
  check('P3: ekspor menghasilkan berkas .xlsx', /^Cashflow_Transaksi_2026-11\.xlsx$/.test(captured.name), captured.name);
  check('P3: berkas tidak kosong', captured.size > 1000, `${captured.size} byte`);

  const xlsxPath = path.join(OUT_DIR, 'hasil-ekspor.xlsx');
  writeFileSync(xlsxPath, Buffer.from(captured.b64, 'base64'));
  console.log(`  (berkas ekspor disimpan: ${xlsxPath})`);

  /* P10 — responsif desktop & mobile */
  const desktop = await evaluate('return { overflow: document.documentElement.scrollWidth - window.innerWidth, w: window.innerWidth };');
  check('P10: desktop 1280 tanpa overflow horizontal', desktop.overflow <= 1, JSON.stringify(desktop));

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  const mobile = await evaluate(`
    const targets = [...document.querySelectorAll('#cf-pw-panel button, #cf-pw-panel input, .export-filters input, .export-filters select, #cf-pw-toggle')]
      .map(el => ({ el, r: el.getBoundingClientRect(), cs: getComputedStyle(el) }))
      .filter(({r, cs}) => r.width > 0 && r.height > 0 && cs.display !== 'none');
    const kecil = targets.filter(({r}) => Math.min(r.width, r.height) < 32);
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      w: window.innerWidth,
      kecil: kecil.length,
      total: targets.length,
      contohKecil: kecil.map(({el, r}) => (el.id || el.className) + ':' + Math.round(r.width) + 'x' + Math.round(r.height))
    };
  `);
  check('P10: mobile 390 tanpa overflow horizontal', mobile.overflow <= 1, JSON.stringify(mobile));
  check('P10: kontrol di mobile berukuran sentuh memadai', mobile.kecil === 0, `${mobile.kecil}/${mobile.total} → ${mobile.contohKecil.join(', ')}`);
  await send('Emulation.clearDeviceMetricsOverride');

  await evaluate("document.getElementById('cf-pw-toggle').click(); return true;");
  await sleep(300);
  check('P1: form dapat ditutup kembali', await evaluate("return document.getElementById('cf-pw-panel').hidden === true;"));

  check('tidak ada exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL VERIFIKASI UI CASHFLOW: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.name} (${item.detail})`);
process.exit(passed === results.length ? 0 : 1);
