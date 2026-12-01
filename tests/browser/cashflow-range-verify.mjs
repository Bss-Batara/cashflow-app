/** Verifikasi fitur RENTANG DATA + pembersihan UI ekspor + teks akun (browser nyata). */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = process.env.CF_URL || 'http://127.0.0.1:3000/';
const PORT = Number(process.env.CF_CDP_PORT || 9631);
const CHROME = process.env.CF_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = process.env.CF_OUT || path.join(process.cwd(), '.release', 'cashflow-verify');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`);
}

const profile = mkdtempSync(path.join(tmpdir(), 'cf-range-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu',
  '--window-size=1280,900', 'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });

async function findPage() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* belum siap */ }
    await sleep(250);
  }
  throw new Error('halaman CDP tidak ditemukan');
}

const page = await findPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
let id = 1;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const m = JSON.parse(event.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    return;
  }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception');
});
const send = (method, params = {}) => {
  const rid = id++;
  ws.send(JSON.stringify({ id: rid, method, params }));
  return new Promise((resolve, reject) => pending.set(rid, { resolve, reject }));
};
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal');
  return r.result.value;
};

const monthName = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

try {
  mkdirSync(OUT, { recursive: true });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) {
    ready = await evaluate('return !!(window.app && window.financeStore && window.cashflowDateRange);').catch(() => false);
    if (ready) break;
    await sleep(250);
  }
  check('aplikasi + modul Rentang Data termuat', ready === true);

  // Data lintas bulan untuk menguji filter & ekspor.
  await evaluate(`
    window.financeStore.saveTransactions([
      { id: 'r1', type: 'expense', title: 'Dalam range', amount: 11100, category: 'Konsumsi', date: '${new Date().toISOString().slice(0, 8)}01', wallet: 'Tunai', note: '' },
      { id: 'r2', type: 'expense', title: 'Dalam range 2', amount: 22200, category: 'Konsumsi', date: '${new Date().toISOString().slice(0, 10)}', wallet: 'Tunai', note: '' },
      { id: 'r3', type: 'expense', title: 'Luar range lama', amount: 33300, category: 'Konsumsi', date: '2025-01-15', wallet: 'Tunai', note: '' }
    ]);
    window.app.navigateTo('settings');
    return true;
  `);
  await sleep(800);

  /* Default range */
  const def = await evaluate(`
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    const range = window.cashflowDateRange.get();
    return { range: range, today: today, expectedFrom: today.slice(0, 7) + '-01', label: document.getElementById('range-label').textContent.trim() };
  `);
  check('default From = tanggal 1 bulan berjalan', def.range.from === def.expectedFrom, `${def.range.from} vs ${def.expectedFrom}`);
  check('default To = hari ini', def.range.to === def.today, `${def.range.to} vs ${def.today}`);
  check('label menampilkan range default (bukan kosong/"Belum dipilih")',
    def.label.includes(String(Number(def.range.from.slice(8, 10)))) && !/Belum dipilih/i.test(def.label) && def.label.includes(monthName[Number(def.range.from.slice(5, 7)) - 1]), def.label);

  /* Inklusif */
  const incl = await evaluate(`
    const before = window.cashflowDateRange.matches('2000-01-01');
    const after = window.cashflowDateRange.matches('2099-12-31');
    return { before: before, after: after };
  `);
  check('tanggal di luar range tidak cocok', incl.before === false && incl.after === false, JSON.stringify(incl));

  /* Modal: tersembunyi sebelum diklik */
  const modalClosed = await evaluate("return document.getElementById('range-modal').classList.contains('active') === false;");
  check('modal kalender tertutup sebelum tombol diklik', modalClosed === true);

  await evaluate("document.getElementById('range-open').click(); return true;");
  await sleep(500);
  const modalOpen = await evaluate(`
    const modal = document.getElementById('range-modal');
    const head = modal.querySelector('#range-title').textContent.trim();
    const weekdays = [...modal.querySelectorAll('.range-weekdays span')].map(s => s.textContent.trim());
    const cols = getComputedStyle(modal.querySelector('.range-grid')).gridTemplateColumns.split(' ').length;
    const from = document.getElementById('range-from').value;
    const to = document.getElementById('range-to').value;
    const hasReset = !!document.getElementById('range-reset');
    const hasClose = !!document.getElementById('range-close');
    const hasConfirm = !!document.getElementById('range-confirm');
    const monthLabel = document.getElementById('range-month').textContent.trim();
    return { active: modal.classList.contains('active'), head: head, weekdays: weekdays, cols: cols, from: from, to: to, hasReset: hasReset, hasClose: hasClose, hasConfirm: hasConfirm, monthLabel: monthLabel };
  `);
  check('modal terbuka setelah tombol Rentang Data diklik', modalOpen.active === true);
  check('header modal "Date Range"', modalOpen.head === 'Date Range', modalOpen.head);
  check('kalender 7 kolom', modalOpen.cols === 7, String(modalOpen.cols));
  check('header hari SUN–SAT', modalOpen.weekdays.join(',') === 'SUN,MON,TUE,WED,THU,FRI,SAT', modalOpen.weekdays.join(','));
  check('input From/To terisi default', modalOpen.from === def.range.from && modalOpen.to === def.range.to, `${modalOpen.from} / ${modalOpen.to}`);
  check('tombol Reset, Close, Confirm tersedia', modalOpen.hasReset && modalOpen.hasClose && modalOpen.hasConfirm);
  check('label bulan pada kalender terisi', modalOpen.monthLabel.length > 3, modalOpen.monthLabel);

  /* Navigasi bulan */
  const nav = await evaluate(`
    const before = document.getElementById('range-month').textContent.trim();
    document.getElementById('range-prev').click();
    const prev = document.getElementById('range-month').textContent.trim();
    document.getElementById('range-next').click();
    document.getElementById('range-next').click();
    const next = document.getElementById('range-month').textContent.trim();
    return { before: before, prev: prev, next: next };
  `);
  check('navigasi bulan sebelumnya berubah', nav.prev !== nav.before, `${nav.before} → ${nav.prev}`);
  check('navigasi bulan berikutnya berubah', nav.next !== nav.prev, `${nav.prev} → ${nav.next}`);

  /* Pilih range lintas bulan lewat klik tanggal */
  const crossMonth = await evaluate(`
    document.getElementById('range-reset').click();
    const cells = [...document.querySelectorAll('#range-grid .range-day[data-date]')];
    const first = cells[0].getAttribute('data-date');
    document.getElementById('range-next').click();
    const nextCells = [...document.querySelectorAll('#range-grid .range-day[data-date]')];
    const last = nextCells[Math.min(20, nextCells.length - 1)].getAttribute('data-date');
    document.getElementById('range-prev').click();
    return { first: first, last: last };
  `);
  const picked = await evaluate(`
    const clickIso = (iso) => {
      const node = document.querySelector('#range-grid .range-day[data-date="' + iso + '"]');
      if (!node) { document.getElementById('range-next').click(); }
      const again = document.querySelector('#range-grid .range-day[data-date="' + iso + '"]');
      if (again) again.click();
      return Boolean(again);
    };
    clickIso(${JSON.stringify(crossMonth.first)});
    return { from: document.getElementById('range-from').value, to: document.getElementById('range-to').value };
  `);
  check('klik tanggal mengisi From', picked.from === crossMonth.first, `${picked.from} vs ${crossMonth.first}`);
  const rangeSet = await evaluate(`
    document.getElementById('range-from').value = '${crossMonth.first}';
    document.getElementById('range-to').value = '${crossMonth.last}';
    document.getElementById('range-from').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('range-to').dispatchEvent(new Event('change', { bubbles: true }));
    const start = document.querySelector('#range-grid .range-day.is-start');
    const end = document.querySelector('#range-grid .range-day.is-end');
    return { from: document.getElementById('range-from').value, to: document.getElementById('range-to').value, hasStart: !!start, endDate: end ? end.getAttribute('data-date') : '' };
  `);
  check('input manual From/To terpasang', rangeSet.from === crossMonth.first && rangeSet.to === crossMonth.last, JSON.stringify(rangeSet));

  /* Validasi range terbalik */
  const invalid = await evaluate(`
    document.getElementById('range-from').value = '${crossMonth.last}';
    document.getElementById('range-to').value = '${crossMonth.first}';
    document.getElementById('range-from').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('range-to').dispatchEvent(new Event('change', { bubbles: true }));
    return document.getElementById('range-error').textContent.trim();
  `);
  check('range terbalik ditolak dengan pesan', invalid.length > 0, invalid || '(tanpa pesan)');

  /* Reset → kembali default, lalu Confirm */
  const afterReset = await evaluate(`
    document.getElementById('range-reset').click();
    return { from: document.getElementById('range-from').value, to: document.getElementById('range-to').value };
  `);
  check('Reset mengembalikan default bulan berjalan', afterReset.from === def.range.from && afterReset.to === def.range.to, JSON.stringify(afterReset));

  const confirmed = await evaluate(`
    document.getElementById('range-confirm').click();
    return { active: document.getElementById('range-modal').classList.contains('active'), label: document.getElementById('range-label').textContent.trim(), state: window.cashflowDateRange.get() };
  `);
  check('Confirm menutup modal', confirmed.active === false);
  check('Confirm menerapkan range ke state & label', confirmed.state.from === def.range.from && confirmed.label.length > 5, JSON.stringify(confirmed.label));

  /* Filter tampilan: transaksi di luar range tidak tampil */
  const display = await evaluate(`
    window.cashflowDateRange.set('${new Date().toISOString().slice(0, 7)}-01', '${new Date().toISOString().slice(0, 10)}');
    window.app.navigateTo('expenses');
    await new Promise(r => setTimeout(r, 600));
    const rows = [...document.querySelectorAll('#expense-list-container .tx-item, #expense-list-container tr, .tx-list .tx-item')].map(n => n.textContent).join(' ');
    const all = document.body.innerText;
    return { ada2025: /Luar range lama/.test(all), adaDalam: /Dalam range/.test(all) };
  `);
  check('transaksi DI LUAR range tidak ditampilkan', display.ada2025 === false, JSON.stringify(display));
  check('transaksi DALAM range tetap ditampilkan', display.adaDalam === true);

  /* Ekspor memakai range aktif (tangkap byte .xlsx) */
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
      window.cashflowDateRange.set('${new Date().toISOString().slice(0, 7)}-01', '${new Date().toISOString().slice(0, 10)}');
      window.cashflowXlsx.exportTransactions();
      setTimeout(() => { HTMLAnchorElement.prototype.click = realClick; }, 500);
    });
  `);
  check('ekspor menghasilkan .xlsx sesuai range', /^Cashflow_Transaksi_/.test(captured.name) && captured.name.endsWith('.xlsx'), captured.name);
  writeFileSync(path.join(OUT, 'range-export.xlsx'), Buffer.from(captured.b64, 'base64'));

  /* UI ekspor & teks (kembali ke Pengaturan agar teksnya dirender) */
  await evaluate("window.app.navigateTo('settings'); return true;");
  await sleep(1200);
  const ui = await evaluate(`
    const text = document.body.innerText;
    return {
      snippet: text.replace(/\s+/g, ' ').slice(0, 120),
      csv: /Ekspor Transaksi ke CSV/.test(text),
      backup: /Download Backup JSON/.test(text),
      restore: /Restore Backup JSON/.test(text),
      xlsx: /Ekspor ke Excel \\(.xlsx\\)/.test(text),
      deskripsi: /Pilih rentang data lalu ekspor ke Excel/.test(text),
      boldBulan: [...document.querySelectorAll('strong')].some(s => s.textContent.trim() === 'bulan berjalan'),
      akun1: /Keuangan yang Sehat di Mulai dari Kesadaran !/.test(text),
      akunBold: [...document.querySelectorAll('strong')].some(s => s.textContent.includes('Kebebasan')),
      akunBold2: [...document.querySelectorAll('strong')].some(s => s.textContent.includes('Finansial di Masa Depan')),
      masukSebagai: /Masuk sebagai/.test(text)
    };
  `);
  check('tombol CSV dihapus dari UI', ui.csv === false);
  check('tombol Backup JSON dihapus dari UI', ui.backup === false);
  check('tombol Restore JSON dihapus dari UI', ui.restore === false);
  check('tombol Ekspor ke Excel tetap ada', ui.xlsx === true, ui.snippet);
  check('deskripsi ekspor sesuai', ui.deskripsi === true && ui.boldBulan === true);
  check('teks akun sesuai (kapitalisasi + !)', ui.akun1 === true);
  check('bold "Kebebasan" dan "Finansial di Masa Depan"', ui.akunBold && ui.akunBold2);
  check('"Masuk sebagai" dipertahankan', ui.masukSebagai === true);

  /* Responsif */
  const desktop = await evaluate('return document.documentElement.scrollWidth - window.innerWidth;');
  check('desktop 1280 tanpa overflow', desktop <= 1, `${desktop}px`);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  const mobile = await evaluate(`
    document.getElementById('range-open').click();
    await new Promise(r => setTimeout(r, 400));
    const modal = document.querySelector('.range-modal');
    const cells = [...document.querySelectorAll('#range-grid .range-day[data-date]')];
    const small = cells.filter(c => Math.min(c.getBoundingClientRect().width, c.getBoundingClientRect().height) < 32).length;
    return { overflow: document.documentElement.scrollWidth - window.innerWidth, modalWidth: Math.round(modal.getBoundingClientRect().width), small: small, total: cells.length, active: document.getElementById('range-modal').classList.contains('active') };
  `);
  check('mobile 390 tanpa overflow horizontal', mobile.overflow <= 1, `${mobile.overflow}px`);
  check('modal kalender muat di layar HP', mobile.modalWidth > 200 && mobile.modalWidth <= 390, `${mobile.modalWidth}px`);
  check('sel kalender berukuran sentuh memadai', mobile.small === 0, `${mobile.small}/${mobile.total}`);
  await send('Emulation.clearDeviceMetricsOverride');
  await evaluate("document.getElementById('range-close').click(); return true;");

  check('tidak ada exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL VERIFIKASI RENTANG DATA: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.name} (${item.detail})`);
process.exit(passed === results.length ? 0 : 1);
