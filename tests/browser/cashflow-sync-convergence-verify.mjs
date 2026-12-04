/**
 * cashflow-sync-convergence-verify.mjs — KONVERGENSI DATA ANTAR PERANGKAT (kasus nyata produksi).
 *
 * Latar: pengguna melaporkan "data baru hanya muncul di perangkat yang mencatat; perangkat
 * lain tidak menerima". Verifier ini meniru PRODUKSI apa adanya (bukan mock yang dimudahkan):
 *   - daftar kategori server = hasil seed Categories.gs yang sebenarnya,
 *   - createTransaction MENOLAK categoryId yang tidak dikenal pemilik (seperti
 *     assertActiveCategory_ di backend), dan
 *   - pilihan kategori pada form = daftar ASLI aplikasi (12 pengeluaran), termasuk kategori
 *     yang dulu belum terdaftar di server ('Lain-lain', 'Cicilan & Finansial', dst).
 *
 * Setiap skenario memakai SESI BROWSER TERPISAH supaya state/localStorage tidak saling
 * mengotori (pelajaran dari verifier sebelumnya).
 *
 * S1) kategori UI yang belum terdaftar di server: transaksi TETAP terkirim (tidak macet)
 * S2) SATU item bermasalah TIDAK membekukan seluruh antrean (item lain tetap terkirim,
 *     item bermasalah tetap tersimpan — tidak ada data hilang)
 * S3) dua perangkat dengan akun sama melihat data SAMA (konvergensi)
 * S4) item yang perlu tindakan terlihat pada indikator (tidak diam-diam)
 *
 * Prasyarat: server statis lokal jalan di http://127.0.0.1:3000.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT_DASAR = Number(process.env.CF_CDP_PORT || 9731);
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => {
  results.push({ n, ok: Boolean(ok), d: String(d || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` - ${d}`}`);
};

/** Kategori bawaan server (seedDefaultCategoriesFor_ di Categories.gs) SEBELUM perbaikan. */
const KATEGORI_LAMA = [
  ['income-salary', 'income', 'Gaji', 'Gaji'],
  ['income-freelance', 'income', 'Freelance', 'Freelance'],
  ['income-other', 'income', 'Pendapatan Lainnya', 'Pendapatan lainnya'],
  ['expense-food', 'expense', 'Makanan & Minuman', 'Makanan & minuman'],
  ['expense-transport', 'expense', 'Transportasi', 'Transportasi'],
  ['expense-needs', 'expense', 'Kebutuhan Harian', 'Kebutuhan harian'],
  ['expense-bills', 'expense', 'Tagihan & Utilitas', 'Tagihan & utilitas'],
  ['expense-entertainment', 'expense', 'Hiburan', 'Hiburan'],
  ['expense-education', 'expense', 'Edukasi & Belajar', 'Edukasi & belajar'],
  ['expense-health', 'expense', 'Kesehatan', 'Kesehatan'],
  ['investment-general', 'investment', 'Investasi', 'Investasi']
];

/** Kategori bawaan server SETELAH perbaikan (5 kategori UI yang dulu belum terdaftar). */
const KATEGORI_BARU = KATEGORI_LAMA.concat([
  ['expense-fashion', 'expense', 'Belanja Pribadi & Fashion', 'Belanja Pribadi & Fashion'],
  ['expense-family', 'expense', 'Keluarga, Anak & Orang Tua', 'Keluarga, Anak & Orang Tua'],
  ['expense-charity', 'expense', 'Sedekah, Zakat & Sosial', 'Sedekah, Zakat & Sosial'],
  ['expense-installment', 'expense', 'Cicilan & Finansial', 'Cicilan & Finansial'],
  ['expense-other', 'expense', 'Lain-lain', 'Lain-lain']
]);

const MOCK = (rowsJson, opsi = '{}') => `
  window.__srv = { rows: ${rowsJson}, online: true, posts: [], tolakJudul: String((${opsi}).tolakJudul || '') };
  window.__kategori = ((${opsi}).kategoriBaru === true ? ${JSON.stringify(KATEGORI_BARU)} : ${JSON.stringify(KATEGORI_LAMA)})
    .map(function (k) { return { categoryId: k[0], categoryType: k[1], name: k[2], displayName: k[3], isActive: true }; });
  const real = window.CashflowApi;
  const rows = window.__srv.rows;
  const kategori = window.__kategori;
  const stub = Object.create(Object.getPrototypeOf(real) || Object.prototype);
  Object.assign(stub, real, {
    enabled: function () { return true; },
    getToken: function () { return 'uji'; },
    setToken: function () {},
    isAuthenticated: function () { return true; },
    get: async function (action, params) {
      params = params || {};
      if (action === 'listCategories') {
        const tipe = params.categoryType ? String(params.categoryType) : '';
        return { items: kategori.filter(function (k) { return !tipe || k.categoryType === tipe; }) };
      }
      if (action === 'listInvestments') return { items: [] };
      if (action === 'listTransactions' || action === 'list') {
        if (!window.__srv.online) throw new Error('Tidak dapat menghubungi server. Periksa koneksi internet Anda.');
        const sertakanVoided = String(params.includeVoided || '') === 'true' || params.includeVoided === true;
        return { items: rows.filter(function (r) { return sertakanVoided || r.status !== 'voided'; }) };
      }
      return { items: [] };
    },
    post: async function (action, payload) {
      payload = payload || {};
      window.__srv.posts.push({ action: action, judul: payload.title || payload.name || '' });
      if (!window.__srv.online) throw new Error('Tidak dapat menghubungi server. Periksa koneksi internet Anda.');
      if (action === 'listTransactions' || action === 'listInvestments' || action === 'listCategories') return this.get(action, payload);

      if (action === 'createTransaction') {
        if (window.__srv.tolakJudul && payload.title === window.__srv.tolakJudul) {
          const e = new Error('Category type must match transaction type: expense.');
          e.permanent = true;
          throw e;
        }
        // assertActiveCategory_ (produksi): categoryId wajib dikenal pemilik & tipenya cocok.
        const kat = kategori.find(function (k) { return k.categoryId === payload.categoryId; });
        if (!kat) throw new Error('categoryId does not refer to an active category owned by the user.');
        if (kat.categoryType !== payload.type) throw new Error('Category type must match transaction type: ' + payload.type + '.');
        const ref = payload.clientRef || '';
        if (ref) { const ada = rows.find(function (r) { return r.clientRef === ref; }); if (ada) return ada; }
        const row = {
          transactionId: 'srv-' + (rows.length + 1), clientRef: ref, ownerId: 'uji', type: payload.type,
          title: payload.title, amountMinor: payload.amountMinor, currency: 'IDR', categoryId: payload.categoryId,
          transactionDate: payload.transactionDate, wallet: payload.wallet, note: payload.note,
          status: 'active', version: 1
        };
        rows.push(row);
        return row;
      }
      if (action === 'voidTransaction') {
        const f = rows.find(function (r) { return r.transactionId === payload.transactionId; });
        if (f) { f.status = 'voided'; f.version = (f.version || 1) + 1; return { transactionId: f.transactionId, status: 'voided' }; }
        const e = new Error('Transaction not found.'); e.permanent = true; throw e;
      }
      if (action === 'updateTransaction') {
        const f = rows.find(function (r) { return r.transactionId === payload.transactionId; });
        if (f) {
          f.title = payload.title || f.title;
          f.amountMinor = payload.amountMinor || f.amountMinor;
          f.version = (f.version || 1) + 1;
          return f;
        }
        throw new Error('Transaction not found.');
      }
      return { ok: true };
    }
  });
  window.CashflowApi = stub;
  return true;
`;

const BERSIHKAN = `
  const store = window.financeStore;
  store.saveTransactions([]); store.saveInvestments([]); store.saveSyncQueue([]);
  localStorage.removeItem('cf.voided.v1'); localStorage.removeItem('cf.syncRetired.v1');
  return true;
`;

/** Isi form + submit (memakai opsi kategori ASLI aplikasi). */
const KIRIM = (judul, nominal, kategori, tipe = 'expense') => `
  window.app.openTxModal('${tipe}');
  document.getElementById('tx-input-amount').value = '${nominal}';
  document.getElementById('tx-input-title').value = '${judul}';
  const sel = document.getElementById('tx-input-category');
  const opsiAda = Array.from(sel.options).some(function (o) { return o.value === '${kategori}'; });
  sel.value = '${kategori}';
  document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(function (r) { setTimeout(r, 1400); });
  return {
    opsiAda: opsiAda,
    server: window.__srv.rows.map(function (r) { return { id: r.transactionId, judul: r.title, categoryId: r.categoryId }; }),
    lokal: window.financeStore.getTransactions().map(function (t) { return { id: t.id, judul: t.title, kategori: t.category }; }),
    antrean: window.financeStore.getSyncQueue().length,
    error: window.app.lastSyncError || ''
  };
`;

let portBerikut = PORT_DASAR;
const bukaSesi = async () => {
  const port = portBerikut++;
  const profile = mkdtempSync(join(tmpdir(), 'cf-conv-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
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
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(2700);
  await evaluate(`window.alert = function () {}; window.confirm = function () { return true; }; return true;`).catch(() => { });
  return { evaluate, errors, tutup: async () => { try { ws.close(); } catch { /* sudah */ } try { chrome.kill(); } catch { /* mati */ } await sleep(250); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } } };
};

const sesi = [];
const buka = async () => { const s = await bukaSesi(); sesi.push(s); return s; };

try {
  /* ---------------- S1: kategori UI yang belum terdaftar di server ---------------- */
  console.log('--- S1: kategori "Lain-lain" saat server BELUM punya kategori itu ---');
  const A = await buka();
  await A.evaluate(MOCK('[]') + BERSIHKAN);
  const s1 = await A.evaluate(KIRIM('Belanja Lain-lain', '75000', 'Lain-lain'));
  check('S1a) opsi kategori "Lain-lain" memang ada di form (daftar asli aplikasi)', s1.opsiAda === true, String(s1.opsiAda));
  check('S1b) transaksi TETAP terkirim ke server (tidak macet di perangkat)',
    s1.server.length === 1 && s1.antrean === 0,
    JSON.stringify({ server: s1.server, antrean: s1.antrean, error: s1.error }));
  check('S1c) server menerima categoryId yang SAH (bukan id asing)',
    s1.server.length === 1 && KATEGORI_LAMA.some((k) => k[0] === s1.server[0].categoryId && k[1] === 'expense'),
    JSON.stringify(s1.server[0] || {}));
  check('S1d) tepat SATU baris lokal (tidak ada baris ganda)', s1.lokal.length === 1, JSON.stringify(s1.lokal));

  /* ---------------- S1e: server sudah punya kategori itu → id & label benar ---------------- */
  console.log('--- S1e: server sudah punya kategori itu -> id & label benar ---');
  const B = await buka();
  await B.evaluate(MOCK('[]', '{ kategoriBaru: true }') + BERSIHKAN);
  const alias = await B.evaluate(`
    return {
      lainLain: await window.CashflowApi.resolveCategoryId('Lain-lain', 'expense'),
      cicilan: await window.CashflowApi.resolveCategoryId('Cicilan & Finansial', 'expense'),
      fashion: await window.CashflowApi.resolveCategoryId('Belanja Pribadi & Fashion', 'expense'),
      keluarga: await window.CashflowApi.resolveCategoryId('Keluarga, Anak & Orang Tua', 'expense'),
      sedekah: await window.CashflowApi.resolveCategoryId('Sedekah, Zakat & Sosial', 'expense'),
      gaji: await window.CashflowApi.resolveCategoryId('Gaji Pokok', 'income')
    };
  `);
  check('S1e) 5 kategori UI lama memetakan ke id yang benar + kategori lama tetap benar',
    alias.lainLain === 'expense-other' && alias.cicilan === 'expense-installment' && alias.fashion === 'expense-fashion' &&
    alias.keluarga === 'expense-family' && alias.sedekah === 'expense-charity' && alias.gaji === 'income-salary',
    JSON.stringify(alias));
  const s1f = await B.evaluate(KIRIM('Belanja Lain-lain', '75000', 'Lain-lain') + `
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 700); });
    return {
      server: window.__srv.rows.map(function (r) { return { id: r.transactionId, judul: r.title, categoryId: r.categoryId }; }),
      lokal: window.financeStore.getTransactions().map(function (t) { return { id: t.id, judul: t.title, kategori: t.category }; }),
      antrean: window.financeStore.getSyncQueue().length
    };
  `);
  check('S1f) tersimpan dengan categoryId baru & label "Lain-lain" terbaca utuh setelah tarik',
    s1f.server.length === 1 && s1f.server[0].categoryId === 'expense-other' &&
    s1f.lokal.length === 1 && s1f.lokal[0].kategori === 'Lain-lain',
    JSON.stringify({ server: s1f.server[0] || {}, lokal: s1f.lokal }));

  /* ---------------- S2: satu item bermasalah tidak membekukan antrean ---------------- */
  console.log('--- S2: satu item bermasalah vs item berikutnya ---');
  const C = await buka();
  await C.evaluate(MOCK('[]', '{ kategoriBaru: true, tolakJudul: "Transaksi Bermasalah" }') + BERSIHKAN);
  const s2 = await C.evaluate(`
    const kirim = (judul, nominal, kategori) => {
      window.app.openTxModal('expense');
      document.getElementById('tx-input-amount').value = nominal;
      document.getElementById('tx-input-title').value = judul;
      document.getElementById('tx-input-category').value = kategori;
      document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    kirim('Transaksi Bermasalah', '10000', 'Lain-lain');
    await new Promise(function (r) { setTimeout(r, 1200); });
    kirim('Transaksi Sehat Setelahnya', '25000', 'Makanan & Minuman');
    await new Promise(function (r) { setTimeout(r, 1600); });
    await window.app.processSyncQueue();
    await new Promise(function (r) { setTimeout(r, 900); });
    const antrean = window.financeStore.getSyncQueue();
    return {
      server: window.__srv.rows.map(function (r) { return r.title; }),
      antreanJudul: antrean.map(function (i) { return i.data && i.data.title; }),
      lokalJumlah: window.financeStore.getTransactions().length,
      error: window.app.lastSyncError || ''
    };
  `);
  check('S2a) item SEHAT di belakang item bermasalah TETAP terkirim ke server',
    s2.server.includes('Transaksi Sehat Setelahnya'),
    JSON.stringify({ server: s2.server, antrean: s2.antreanJudul, error: s2.error }));
  check('S2b) item bermasalah DIPERTAHANKAN (tidak ada data hilang) & lokal tetap 2 baris',
    s2.antreanJudul.includes('Transaksi Bermasalah') && s2.lokalJumlah === 2,
    JSON.stringify({ antrean: s2.antreanJudul, lokal: s2.lokalJumlah }));

  /* ---------------- S4: item perlu tindakan terlihat (sesi S2) ---------------- */
  const s4 = await C.evaluate(`
    await window.app.processSyncQueue();
    window.app.updateSyncStatus();
    const box = document.getElementById('pending-sync-indicator');
    const hint = document.getElementById('pending-sync-hint');
    const hitung = document.getElementById('pending-sync-count');
    return { state: box ? box.dataset.state : null, hitung: hitung ? hitung.textContent : null, hint: hint ? hint.textContent : null, error: window.app.lastSyncError || '' };
  `);
  check('S4) indikator "belum tersinkron" aktif & menyebut item yang perlu tindakan',
    s4.state === 'pending' && Number(s4.hitung) >= 1 && /tindakan|perhatian/i.test(s4.hint || ''),
    JSON.stringify(s4));

  /* ---------------- S3: dua perangkat, akun sama -> data SAMA (kondisi terburuk:
     server belum punya 2 kategori yang dipakai) ---------------- */
  console.log('--- S3: konvergensi dua perangkat (kategori server belum lengkap) ---');
  const D = await buka();
  await D.evaluate(MOCK('[]') + BERSIHKAN);
  const kirimA = await D.evaluate(`
    const daftar = [
      ['Cicilan Motor', '900000', 'Cicilan & Finansial', 'expense'],
      ['Makan Siang', '35000', 'Makanan & Minuman', 'expense'],
      ['Sedekah Jumat', '50000', 'Sedekah, Zakat & Sosial', 'expense'],
      ['Gaji Bulan Ini', '7000000', 'Gaji Pokok', 'income']
    ];
    for (const item of daftar) {
      window.app.openTxModal(item[3]);
      document.getElementById('tx-input-amount').value = item[1];
      document.getElementById('tx-input-title').value = item[0];
      document.getElementById('tx-input-category').value = item[2];
      document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(function (r) { setTimeout(r, 1400); });
    }
    await window.app.processSyncQueue();
    await new Promise(function (r) { setTimeout(r, 900); });
    return {
      server: window.__srv.rows.map(function (r) { return r.title; }).sort(),
      lokal: window.financeStore.getTransactions().map(function (t) { return t.title; }).sort(),
      antrean: window.financeStore.getSyncQueue().length,
      error: window.app.lastSyncError || ''
    };
  `);
  check('S3a) PERANGKAT A: 4 transaksi (2 kategori belum terdaftar) sampai ke server',
    kirimA.server.length === 4 && kirimA.antrean === 0,
    JSON.stringify({ server: kirimA.server, antrean: kirimA.antrean, error: kirimA.error }));

  const serverJson = await D.evaluate(`return JSON.stringify(window.__srv.rows);`);
  const E = await buka();
  await E.evaluate(MOCK(serverJson) + BERSIHKAN);
  const lihatB = await E.evaluate(`
    await window.app.syncFromSpreadsheet();
    await new Promise(function (r) { setTimeout(r, 700); });
    return {
      lokal: window.financeStore.getTransactions().map(function (t) { return t.title; }).sort(),
      kategori: window.financeStore.getTransactions().map(function (t) { return t.category; }).sort(),
      antrean: window.financeStore.getSyncQueue().length
    };
  `);
  check('S3b) PERANGKAT B (akun sama) melihat data yang SAMA dengan perangkat A',
    JSON.stringify(lihatB.lokal) === JSON.stringify(kirimA.lokal) && kirimA.lokal.length === 4,
    JSON.stringify({ A: kirimA.lokal, B: lihatB.lokal }));
  check('S3c) nama kategori terbaca sebagai nama (bukan id teknis) di perangkat B',
    lihatB.kategori.length === 4 && lihatB.kategori.every((k) => !/^expense-|^income-/.test(k)),
    JSON.stringify(lihatB.kategori));

  check('tanpa exception JavaScript di semua sesi',
    sesi.every((s) => s.errors.length === 0),
    JSON.stringify(sesi.map((s) => s.errors.slice(0, 1)).filter((e) => e.length)));
} catch (error) {
  check('verifikasi konvergensi berjalan', false, error.message);
} finally {
  for (const s of sesi) await s.tutup();
}

const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI KONVERGENSI SINKRONISASI: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
