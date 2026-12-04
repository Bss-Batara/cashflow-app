/**
 * category-contract.test.mjs — KONTRAK KATEGORI (UI ⇄ server).
 *
 * Akar masalah nyata di produksi: daftar kategori di UI (js/app.js) memuat opsi yang
 * TIDAK punya padanan di server (seed Categories.gs) dan tidak ada alias di js/api.js.
 * Akibatnya `resolveCategoryId` melempar error, create tidak pernah terkirim, dan
 * antrean sinkronisasi membekukan diri → "data baru hanya muncul di perangkat yang mencatat".
 *
 * Uji ini statis (tanpa browser, tanpa jaringan): memastikan SETIAP kategori yang bisa
 * dipilih pengguna pasti dapat dipetakan ke categoryId milik server untuk tipe yang sama.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = readFileSync(join(AKAR, 'js', 'app.js'), 'utf8');
const api = readFileSync(join(AKAR, 'js', 'api.js'), 'utf8');
const categoriesGs = readFileSync(join(AKAR, 'backend', 'apps-script', 'Categories.gs'), 'utf8');

/** Ambil isi array literal `const NAMA = [ ... ];` dari kode. */
const ambilArrayString = (sumber, nama) => {
  const pola = new RegExp(`const\\s+${nama}\\s*=\\s*\\[([\\s\\S]*?)\\];`);
  const cocok = sumber.match(pola);
  if (!cocok) throw new Error(`Array ${nama} tidak ditemukan`);
  return [...cocok[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
};

/** Ambil peta alias dari js/api.js: { 'nama ui': 'category-id' }. */
const ambilAlias = (sumber) => {
  const blok = sumber.match(/const aliases = \{([\s\S]*?)\};/);
  if (!blok) throw new Error('Peta aliases tidak ditemukan di js/api.js');
  const hasil = {};
  for (const baris of blok[1].split('\n')) {
    const m = baris.match(/'([^']+)'\s*:\s*'([^']+)'/);
    if (m) hasil[m[1].trim().toLowerCase()] = m[2];
  }
  return hasil;
};

/** Ambil daftar kategori yang di-seed backend: id, tipe, name, displayName. */
const ambilSeedServer = (sumber) => {
  const daftar = [];
  for (const m of sumber.matchAll(/\['([a-z][a-z-]*)',\s*'(income|expense|investment)',\s*'([^']+)',\s*'([^']+)'/g)) {
    daftar.push({ id: m[1], tipe: m[2], nama: m[3], display: m[4] });
  }
  return daftar;
};

const ALIAS = ambilAlias(api);
const SERVER = ambilSeedServer(categoriesGs);
const OPSI_EXPENSE = ambilArrayString(app, 'EXPENSE_CATEGORIES');
const OPSI_INCOME = ambilArrayString(app, 'INCOME_CATEGORIES');

const petakan = (nama, tipe) => {
  const alias = ALIAS[nama.trim().toLowerCase()];
  return SERVER.find((k) => k.tipe === tipe && (
    (alias && k.id === alias) ||
    k.nama.toLowerCase() === nama.trim().toLowerCase() ||
    k.display.toLowerCase() === nama.trim().toLowerCase()
  )) || null;
};

test('seed kategori server terbaca (sanitas berkas backend)', () => {
  assert.ok(SERVER.length >= 10, `hanya ${SERVER.length} kategori terbaca dari Categories.gs`);
  assert.ok(SERVER.some((k) => k.id === 'expense-food'), 'kategori bawaan expense-food harus ada');
  assert.ok(SERVER.some((k) => k.id === 'income-salary'), 'kategori bawaan income-salary harus ada');
});

test('setiap kategori PENGELUARAN di UI punya categoryId server yang sah', () => {
  const tidakTerpetakan = OPSI_EXPENSE.filter((nama) => !petakan(nama, 'expense'));
  assert.deepEqual(tidakTerpetakan, [],
    `kategori UI tanpa padanan di server (memblokir sinkronisasi): ${tidakTerpetakan.join(', ')}`);
});

test('setiap kategori PEMASUKAN di UI punya categoryId server yang sah', () => {
  const tidakTerpetakan = OPSI_INCOME.filter((nama) => !petakan(nama, 'income'));
  assert.deepEqual(tidakTerpetakan, [],
    `kategori UI tanpa padanan di server (memblokir sinkronisasi): ${tidakTerpetakan.join(', ')}`);
});

test('semua alias di js/api.js menunjuk id yang benar-benar di-seed backend', () => {
  const idServer = new Set(SERVER.map((k) => k.id));
  const yatim = Object.entries(ALIAS).filter(([, id]) => !idServer.has(id)).map(([nama, id]) => `${nama} -> ${id}`);
  assert.deepEqual(yatim, [], `alias menunjuk id yang tidak ada di server: ${yatim.join(', ')}`);
});
