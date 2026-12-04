/**
 * cashflow-encoding-icons-verify.mjs — ENCODING (mojibake) + IKON PEMASUKAN/PENGELUARAN.
 *
 * Latar: pemilik melaporkan (a) karakter rusak di sekitar tombol nominal cepat, (b) karakter
 * rusak di sekitar nominal transaksi, dan (c) ikon pemasukan/pengeluaran belum konsisten di
 * mobile & desktop. Verifier ini mengukur hasil NYATA di browser:
 *
 *   A) Tidak ada mojibake di teks halaman (mobile & desktop), diukur dari karakter yang
 *      benar-benar tampil — bukan dari kode sumber saja.
 *   B) Tombol nominal cepat: label bersih (+000/+10rb/+25rb/+50rb/+100rb), tombol hapus
 *      memakai ikon (bukan karakter rusak), dan FUNGSINYA benar saat diklik.
 *   C) Nominal transaksi: format Rupiah benar & bebas karakter rusak.
 *   D) Ikon: kartu ringkasan, kartu halaman Pemasukan/Pengeluaran, dan daftar transaksi
 *      memakai panah NAIK (merah, pengeluaran) / TURUN (hijau, pemasukan).
 *   E) Fungsi transaksi tetap jalan (buat pemasukan & pengeluaran) — TIDAK menyentuh
 *      mekanisme sinkronisasi, hanya memastikan tidak ada regresi.
 *
 * Prasyarat: server statis lokal jalan di http://127.0.0.1:3000 (atau set CF_URL).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT_DASAR = Number(process.env.CF_CDP_PORT || 9761);
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL_TARGET = process.env.CF_URL || 'http://127.0.0.1:3000/';
const SHOT_DIR = process.env.CF_SHOT_DIR || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => {
  results.push({ n, ok: Boolean(ok), d: String(d || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` - ${d}`}`);
};

/** Mock GAS minimal (server tiruan di halaman; tidak menyentuh data produksi). */
const MOCK = `
  window.__srv = { rows: [], online: true };
  window.__kategori = [
    { categoryId: 'income-salary', categoryType: 'income', name: 'Gaji Pokok', displayName: 'Gaji Pokok', isActive: true },
    { categoryId: 'expense-food', categoryType: 'expense', name: 'Makanan & Minuman', displayName: 'Makanan & Minuman', isActive: true }
  ];
  const real = window.CashflowApi;
  const rows = window.__srv.rows;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  Object.assign(stub, real, {
    enabled: function () { return true; }, getToken: function () { return 'uji'; }, setToken: function () {}, isAuthenticated: function () { return true; },
    get: async function (action, params) {
      params = params || {};
      if (action === 'listCategories') { const t = params.categoryType ? String(params.categoryType) : ''; return { items: window.__kategori.filter(function (k) { return !t || k.categoryType === t; }) }; }
      if (action === 'listInvestments') return { items: [] };
      if (action === 'listTransactions' || action === 'list') return { items: rows.filter(function (r) { return r.status !== 'voided'; }) };
      return { items: [] };
    },
    post: async function (action, payload) {
      payload = payload || {};
      if (action === 'createTransaction') {
        const row = { transactionId: 'srv-' + (rows.length + 1), clientRef: payload.clientRef || '', ownerId: 'uji', type: payload.type, title: payload.title, amountMinor: payload.amountMinor, currency: 'IDR', categoryId: payload.categoryId, transactionDate: payload.transactionDate, wallet: payload.wallet, note: payload.note, status: 'active', version: 1 };
        rows.push(row); return row;
      }
      return this.get(action, payload);
    }
  });
  window.CashflowApi = stub;
`;

const PROFIL = `
  const wrap = (sel) => document.querySelector(sel);
  const angka = (css) => { const m = String(css || '').match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/); return m ? { r: +m[1], g: +m[2], b: +m[3] } : null; };
  const ikon = (el) => {
    if (!el) return null;
    const svg = el.tagName && el.tagName.toLowerCase() === 'svg' ? el : el.querySelector('svg');
    const line = svg ? svg.querySelector('line') : null;
    const rect = el.getBoundingClientRect();
    return {
      adaSvg: Boolean(svg),
      teks: (el.textContent || '').trim(),
      stroke: svg ? getComputedStyle(svg).stroke : '',
      warna: getComputedStyle(el).color,
      y1: line ? Number(line.getAttribute('y1')) : NaN,
      y2: line ? Number(line.getAttribute('y2')) : NaN,
      w: Math.round(rect.width), h: Math.round(rect.height),
      svgW: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
      svgH: svg ? Math.round(svg.getBoundingClientRect().height) : 0
    };
  };
  const mojibake = (teks) => {
    const t = String(teks || '');
    const temuan = [];
    if (/\\u00e2\\u20ac|\\u00e2\\u201e|\\u00e2\\u201c|\\u00e2\\u201d/.test(t)) temuan.push('kutip/tanda baca (\\u00e2\\u20ac\\u2026)');
    if (/\\u00e2\\u2020|\\u00e2\\u2021/.test(t)) temuan.push('panah (\\u00e2\\u2020)');
    if (/\\u00e2\\u0153|\\u00e2\\u0152/.test(t)) temuan.push('simbol (\\u00e2\\u0153)');
    if (/\\u00f0\\u0178|\\u00f0\\u2019/.test(t)) temuan.push('emoji (\\u00f0\\u0178)');
    if (/\\u00c3\\u00a2|\\u00c3\\u00a9|\\u00c3\\u00a8/.test(t)) temuan.push('huruf beraksen (\\u00c3)');
    if (/\\ufffd/.test(t)) temuan.push('U+FFFD');
    return temuan;
  };
`;

let portBerikut = PORT_DASAR;
const bukaSesi = async (lebar, tinggi, mobile) => {
  const port = portBerikut++;
  const profile = mkdtempSync(join(tmpdir(), 'cf-enc-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', `--window-size=${lebar},${tinggi}`, 'about:blank'], { stdio: 'ignore' });
  let page = null;
  for (let i = 0; i < 60 && !page; i += 1) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum siap */ }
    if (!page) await sleep(250);
  }
  if (!page) throw new Error('Chrome DevTools tidak tersedia');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 1; const pend = new Map(); const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => { });
    if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140));
  });
  var send = (method, params = {}) => {
    const rid = id++;
    ws.send(JSON.stringify({ id: rid, method, params }));
    return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 30000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); });
  };
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal');
    return r.result.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: lebar, height: tinggi, deviceScaleFactor: mobile ? 2 : 1, mobile: Boolean(mobile) });
  await send('Page.navigate', { url: URL_TARGET });
  await sleep(2900);
  await evaluate(`window.alert = function () {}; window.confirm = function () { return true; }; return true;`).catch(() => { });
  const tangkap = async (nama) => {
    if (!SHOT_DIR) return;
    try {
      const shot = await send('Page.captureScreenshot', { format: 'png', fullPage: false });
      const file = join(SHOT_DIR, `encoding-${nama}.png`);
      writeFileSync(file, Buffer.from(shot.data, 'base64'));
      console.log(`  [bukti] tangkapan layar: ${file}`);
    } catch (error) { console.log(`  [bukti] gagal: ${error.message}`); }
  };
  return { evaluate, errors, tangkap, tutup: async () => { try { ws.close(); } catch { /* sudah */ } try { chrome.kill(); } catch { /* mati */ } await sleep(250); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } } };
};

const sesi = [];
const buka = async (l, t, m) => { const s = await bukaSesi(l, t, m); sesi.push(s); return s; };

/* ---------------------------------------------------------------------------
   PEMERIKSAAN ASET (statis): tidak ada mojibake / U+FFFD di berkas yang disajikan.
   Menangkap karakter rusak yang hanya muncul pada keadaan tertentu (mis. pesan
   "Menghubungi server..." yang hanya tampil sesaat setelah tombol Tes Koneksi diklik).
   --------------------------------------------------------------------------- */
const ASET = ['index.html', 'js/config.js', 'js/api.js', 'js/store.js', 'js/charts.js', 'js/auth.js',
  'js/date-range.js', 'js/export-xlsx.js', 'js/app.js', 'css/style.css', 'css/login.css', 'sw.js'];
const POLA_RUSAK = /[\u00e2\u20ac\u201c\u201d\u2020\u2021\u0153\u0152]|[\u00f0\u0178]|[\u00c3][\u00a2\u00a9\u00a8]|\uFFFD/;

try {
  const dasar = new URL('.', URL_TARGET);
  const temuan = {};
  for (const nama of ASET) {
    const url = new URL(nama, dasar).href;
    try {
      const teks = await (await fetch(url, { cache: 'no-store' })).text();
      const cocok = teks.match(POLA_RUSAK);
      if (cocok) {
        const posisi = teks.indexOf(cocok[0]);
        temuan[nama] = {
          karakter: cocok[0],
          titik: 'U+' + cocok[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0'),
          konteks: teks.slice(Math.max(0, posisi - 45), posisi + 25).replace(/\s+/g, ' ')
        };
      }
    } catch (error) {
      temuan[nama] = { error: String(error.message) };
    }
  }
  check('aset yang disajikan bebas mojibake & U+FFFD (semua js/css/html/sw)',
    Object.keys(temuan).length === 0, JSON.stringify(temuan));
} catch (error) {
  check('pemeriksaan aset statis berjalan', false, error.message);
}

const MERAH = (c) => c && c.r > 180 && c.g < 90 && c.b < 120;
const HIJAU = (c) => c && c.g > 120 && c.r < 90;
/** Parser warna sisi Node (untuk memeriksa nilai computed style yang dikirim dari browser). */
const angka = (css) => {
  const m = String(css || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) } : null;
};

for (const vp of [{ label: 'desktop', w: 1280, h: 900, mobile: false }, { label: 'mobile', w: 390, h: 844, mobile: true }]) {
  console.log(`--- ${vp.label} (${vp.w}x${vp.h}) ---`);
  let S;
  try {
    S = await buka(vp.w, vp.h, vp.mobile);
    await S.evaluate(MOCK);
    await S.evaluate(`
      const store = window.financeStore;
      store.saveTransactions([]); store.saveInvestments([]); store.saveSyncQueue([]);
      localStorage.removeItem('cf.voided.v1'); localStorage.removeItem('cf.syncRetired.v1');
    `);

    /* ---------- A. MOJIBAKE DI SELURUH TEKS YANG TAMPIL ---------- */
    const teks = await S.evaluate(`
      ${PROFIL}
      const bagian = {};
      const ambil = (nama, el) => { bagian[nama] = el ? el.innerText : null; };
      ambil('seluruh halaman', document.body);
      ambil('modal transaksi', document.getElementById('tx-modal'));
      ambil('modal tabungan', document.getElementById('invest-modal'));
      ambil('kartu pemasukan', document.querySelector('#view-income .metric-card'));
      ambil('banner mobile', document.getElementById('mobile-sync-banner'));
      ambil('pengaturan', document.getElementById('view-settings'));
      const laporan = {};
      Object.keys(bagian).forEach((k) => { const t = mojibake(bagian[k]); if (t.length) laporan[k] = t; });
      return laporan;
    `);
    check(`${vp.label}: tidak ada mojibake di teks yang tampil (seluruh halaman + modal)`,
      Object.keys(teks).length === 0, JSON.stringify(teks));

    /* ---------- B. TOMBOL NOMINAL CEPAT (modal transaksi & modal tabungan) ---------- */
    const chips = await S.evaluate(`
      ${PROFIL}
      window.app.openTxModal('expense');
      await new Promise(function (r) { setTimeout(r, 250); });
      const periksa = (wadah) => {
        const semua = Array.from(wadah.querySelectorAll('.quick-amount-chips .quick-chip'));
        return {
          jumlah: semua.length,
          daftar: semua.map(function (b) {
            const svg = b.querySelector('svg');
            const r = b.getBoundingClientRect();
            return {
              label: (b.textContent || '').trim(),
              adaSvg: Boolean(svg),
              title: b.getAttribute('title') || '',
              mojibake: mojibake(b.textContent),
              w: Math.round(r.width), h: Math.round(r.height),
              overflow: b.scrollWidth > Math.ceil(r.width) + 1
            };
          })
        };
      };
      return { tx: periksa(document.getElementById('tx-modal')), invest: periksa(document.getElementById('invest-modal')) };
    `);
    const chipTx = chips.tx.daftar;
    const nominalChips = chipTx.filter((c) => /^\+/.test(c.label));
    check(`${vp.label}: tombol nominal cepat lengkap (+000, +10rb, +25rb, +50rb, +100rb)`,
      nominalChips.map((c) => c.label).join(',') === '+000,+10rb,+25rb,+50rb,+100rb',
      JSON.stringify(chipTx.map((c) => c.label)));
    check(`${vp.label}: label tombol nominal cepat bersih tanpa karakter rusak (modal transaksi & tabungan)`,
      chipTx.every((c) => c.mojibake.length === 0) && chips.invest.daftar.every((c) => c.mojibake.length === 0),
      JSON.stringify({ tx: chipTx.map((c) => ({ label: c.label, mojibake: c.mojibake })), invest: chips.invest.daftar.map((c) => ({ label: c.label, mojibake: c.mojibake })) }));
    check(`${vp.label}: tombol hapus nominal memakai IKON (bukan karakter rusak) & tidak overflow`,
      chipTx.some((c) => c.adaSvg && c.label === '') && chips.invest.daftar.some((c) => c.adaSvg && c.label === '') &&
      chipTx.every((c) => c.overflow === false) && chips.invest.daftar.every((c) => c.overflow === false),
      JSON.stringify({ tx: chipTx.map((c) => ({ label: c.label, svg: c.adaSvg })), invest: chips.invest.daftar.map((c) => ({ label: c.label, svg: c.adaSvg })) }));

    /* ---------- B2. FUNGSI TOMBOL NOMINAL CEPAT ---------- */
    const fungsi = await S.evaluate(`
      ${PROFIL}
      const modal = document.getElementById('tx-modal');
      const isi = () => String(document.getElementById('tx-input-amount').value || '');
      const tombol = (teks) => Array.from(modal.querySelectorAll('.quick-amount-chips .quick-chip')).find(function (b) { return (b.textContent || '').trim() === teks; });
      const tombolHapus = () => Array.from(modal.querySelectorAll('.quick-amount-chips .quick-chip')).find(function (b) { return b.querySelector('svg') && !(b.textContent || '').trim(); });
      const hasil = {};
      const mulai = (nilai) => { document.getElementById('tx-input-amount').value = nilai; };
      mulai('0'); tombol('+10rb').click(); hasil['+10rb'] = Number(isi());
      mulai('0'); tombol('+25rb').click(); hasil['+25rb'] = Number(isi());
      mulai('0'); tombol('+50rb').click(); hasil['+50rb'] = Number(isi());
      mulai('0'); tombol('+100rb').click(); hasil['+100rb'] = Number(isi());
      mulai(''); tombol('+000').click(); hasil['+000_kosong'] = isi();
      mulai('15'); tombol('+000').click(); hasil['+000_15'] = isi();
      mulai('75000'); hasil['hapus_sebelum'] = isi();
      const hapus = tombolHapus();
      hasil.adaTombolHapus = Boolean(hapus);
      if (hapus) hapus.click();
      hasil['hapus_sesudah'] = isi();
      return hasil;
    `);
    check(`${vp.label}: klik +10rb/+25rb/+50rb/+100rb menambah nominal dengan benar`,
      fungsi['+10rb'] === 10000 && fungsi['+25rb'] === 25000 && fungsi['+50rb'] === 50000 && fungsi['+100rb'] === 100000,
      JSON.stringify(fungsi));
    check(`${vp.label}: tombol +000 menambah tiga nol (kosong -> 1000, 15 -> 15000) & tombol hapus mengosongkan`,
      fungsi['+000_kosong'] === '1000' && fungsi['+000_15'] === '15000' && fungsi['hapus_sebelum'] === '75000' &&
      fungsi.adaTombolHapus === true && fungsi['hapus_sesudah'] === '',
      JSON.stringify({ kosong: fungsi['+000_kosong'], lima: fungsi['+000_15'], adaHapus: fungsi.adaTombolHapus, hapus: fungsi['hapus_sesudah'] }));

    /* ---------- C. NOMINAL TRANSAKSI (FORMAT RUPIAH) ---------- */
    const nominal = await S.evaluate(`
      ${PROFIL}
      const hasil = { format: window.formatIDR(100000), format0: window.formatIDR(0), formatJuta: window.formatIDR(1500000) };
      // Simpan satu transaksi nyata lalu lihat nominal di daftar & tabel.
      window.app.closeTxModal();
      window.app.openTxModal('expense');
      document.getElementById('tx-input-amount').value = '100000';
      document.getElementById('tx-input-title').value = 'Uji Nominal';
      document.getElementById('tx-input-category').value = 'Makanan & Minuman';
      document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(function (r) { setTimeout(r, 1500); });
      window.app.navigateTo('dashboard');
      await new Promise(function (r) { setTimeout(r, 500); });
      const item = document.querySelector('#dash-recent-tx-list .tx-amount');
      const baris = document.querySelector('#dash-recent-tx-list .tx-item');
      hasil.itemNominal = item ? item.textContent.trim() : null;
      hasil.itemMojibake = baris ? mojibake(baris.innerText) : ['baris tidak ada'];
      window.app.navigateTo('expenses');
      await new Promise(function (r) { setTimeout(r, 500); });
      const sel = document.querySelector('#expense-list-container tbody tr td:nth-child(3) .font-bold');
      const barisTabel = document.querySelector('#expense-list-container tbody tr');
      hasil.tabelNominal = sel ? sel.textContent.trim() : null;
      hasil.tabelMojibake = barisTabel ? mojibake(barisTabel.innerText) : ['baris tidak ada'];
      return hasil;
    `);
    check(`${vp.label}: format Rupiah benar (Rp 100.000 / Rp 0 / Rp 1.500.000)`,
      nominal.format === 'Rp 100.000' && nominal.format0 === 'Rp 0' && nominal.formatJuta === 'Rp 1.500.000',
      JSON.stringify({ a: nominal.format, b: nominal.format0, c: nominal.formatJuta }));
    check(`${vp.label}: nominal di daftar & tabel transaksi bersih (tanpa karakter rusak)`,
      /Rp 100\.000/.test(String(nominal.itemNominal || '')) && /Rp 100\.000/.test(String(nominal.tabelNominal || '')) &&
      nominal.itemMojibake.length === 0 && nominal.tabelMojibake.length === 0,
      JSON.stringify({ item: nominal.itemNominal, tabel: nominal.tabelNominal, mojibakeItem: nominal.itemMojibake, mojibakeTabel: nominal.tabelMojibake }));

    /* ---------- D. IKON: KARTU RINGKASAN, HALAMAN, DAFTAR ---------- */
    const ikon = await S.evaluate(`
      ${PROFIL}
      window.app.navigateTo('dashboard');
      await new Promise(function (r) { setTimeout(r, 500); });
      const ringkas = {
        pengeluaran: ikon(wrap('#view-dashboard .metric-card.expense .metric-icon-wrap')),
        pemasukan: ikon(wrap('#view-dashboard .metric-card.income .metric-icon-wrap'))
      };
      const daftar = Array.from(document.querySelectorAll('#dash-recent-tx-list .tx-item')).map(function (row) {
        const bulat = row.querySelector('.tx-icon-circle');
        const teksNominal = row.querySelector('.tx-amount');
        const tipe = /text-income/.test(String(teksNominal && teksNominal.className)) ? 'income' : 'expense';
        return { tipe: tipe, ikon: ikon(bulat), mojibake: mojibake(row.innerText) };
      });
      window.app.navigateTo('income');
      await new Promise(function (r) { setTimeout(r, 500); });
      const halamanPemasukan = ikon(wrap('#view-income .metric-card .metric-icon-wrap'));
      window.app.navigateTo('expenses');
      await new Promise(function (r) { setTimeout(r, 500); });
      const halamanPengeluaran = ikon(wrap('#view-expenses .metric-icon-wrap'));
      return { ringkas: ringkas, daftar: daftar, halamanPemasukan: halamanPemasukan, halamanPengeluaran: halamanPengeluaran };
    `);

    check(`${vp.label}: kartu ringkasan Pengeluaran = panah NAIK merah, Pemasukan = panah TURUN hijau`,
      ikon.ringkas.pengeluaran && ikon.ringkas.pengeluaran.adaSvg && ikon.ringkas.pengeluaran.y1 > ikon.ringkas.pengeluaran.y2 && MERAH(angka(ikon.ringkas.pengeluaran.stroke)) &&
      ikon.ringkas.pemasukan && ikon.ringkas.pemasukan.adaSvg && ikon.ringkas.pemasukan.y1 < ikon.ringkas.pemasukan.y2 && HIJAU(angka(ikon.ringkas.pemasukan.stroke)),
      JSON.stringify({ pengeluaran: ikon.ringkas.pengeluaran, pemasukan: ikon.ringkas.pemasukan }));

    check(`${vp.label}: kartu halaman Pemasukan = panah TURUN hijau`,
      ikon.halamanPemasukan && ikon.halamanPemasukan.adaSvg && ikon.halamanPemasukan.y1 < ikon.halamanPemasukan.y2 && HIJAU(angka(ikon.halamanPemasukan.stroke)),
      JSON.stringify(ikon.halamanPemasukan));
    check(`${vp.label}: kartu halaman Pengeluaran = panah NAIK merah`,
      ikon.halamanPengeluaran && ikon.halamanPengeluaran.adaSvg && ikon.halamanPengeluaran.y1 > ikon.halamanPengeluaran.y2 && MERAH(angka(ikon.halamanPengeluaran.stroke)),
      JSON.stringify(ikon.halamanPengeluaran));

    const barisPengeluaran = ikon.daftar.filter((r) => r.tipe === 'expense');
    check(`${vp.label}: daftar transaksi memakai panah sesuai jenis (pengeluaran = NAIK merah)`,
      barisPengeluaran.length >= 1 && barisPengeluaran.every((r) => r.ikon && r.ikon.adaSvg && r.ikon.y1 > r.ikon.y2 && MERAH(angka(r.ikon.stroke)) && r.ikon.teks === ''),
      JSON.stringify(barisPengeluaran.map((r) => ({ y1: r.ikon && r.ikon.y1, y2: r.ikon && r.ikon.y2, stroke: r.ikon && r.ikon.stroke, teks: r.ikon && r.ikon.teks }))));
    check(`${vp.label}: baris daftar transaksi bebas karakter rusak`,
      ikon.daftar.length >= 1 && ikon.daftar.every((r) => r.mojibake.length === 0),
      JSON.stringify(ikon.daftar.map((r) => r.mojibake).filter((m) => m.length)));

    /* ---------- E. FUNGSI TRANSAKSI (tanpa menyentuh sinkronisasi) ---------- */
    const buat = await S.evaluate(`
      ${PROFIL}
      const store = window.financeStore;
      const sebelum = store.getTransactions().length;
      window.app.openTxModal('income');
      document.getElementById('tx-input-amount').value = '250000';
      document.getElementById('tx-input-title').value = 'Uji Pemasukan';
      document.getElementById('tx-input-category').value = 'Gaji Pokok';
      document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(function (r) { setTimeout(r, 1600); });
      window.app.navigateTo('dashboard');
      await new Promise(function (r) { setTimeout(r, 600); });
      const barisPemasukan = Array.from(document.querySelectorAll('#dash-recent-tx-list .tx-item')).filter(function (row) {
        return /text-income/.test(String((row.querySelector('.tx-amount') || {}).className));
      });
      return {
        sebelum: sebelum,
        sesudah: store.getTransactions().length,
        server: window.__srv.rows.length,
        barisPemasukan: barisPemasukan.map(function (row) {
          const b = row.querySelector('.tx-icon-circle');
          return { ikon: ikon(b), nominal: (row.querySelector('.tx-amount') || {}).textContent.trim(), mojibake: mojibake(row.innerText) };
        })
      };
    `);
    check(`${vp.label}: buat PEMASUKAN tetap bekerja (lokal + server bertambah)`,
      buat.sesudah === buat.sebelum + 1 && buat.server === 2,
      JSON.stringify({ sebelum: buat.sebelum, sesudah: buat.sesudah, server: buat.server }));
    check(`${vp.label}: baris PEMASUKAN memakai panah TURUN hijau & nominal benar`,
      buat.barisPemasukan.length === 1 && buat.barisPemasukan[0].ikon.adaSvg && buat.barisPemasukan[0].ikon.y1 < buat.barisPemasukan[0].ikon.y2 &&
      HIJAU(angka(buat.barisPemasukan[0].ikon.stroke)) && /\+ Rp 250\.000/.test(buat.barisPemasukan[0].nominal) && buat.barisPemasukan[0].mojibake.length === 0,
      JSON.stringify(buat.barisPemasukan));

    await S.tangkap(vp.label);
    check(`${vp.label}: tanpa exception JavaScript`, S.errors.length === 0, JSON.stringify(S.errors.slice(0, 2)));
  } catch (error) {
    check(`${vp.label}: verifikasi encoding & ikon berjalan`, false, error.message);
  }
}

for (const s of sesi) await s.tutup();

const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI ENCODING & IKON: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
