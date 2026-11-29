/**
 * Kemas berkas web CashFlow ke folder www/ untuk dibungkus Capacitor (Android/iOS).
 * Jalankan: node mobile-webpack.mjs   (atau: npm run web:pack)
 */
import { cpSync, mkdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';

const AKAR = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const TUJUAN = join(AKAR, 'www');

// Hanya berkas aplikasi (bukan alat pengembangan) yang dibungkus.
const BERKAS = [
  'index.html', 'manifest.json', 'sw.js',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
];
const FOLDER = ['css', 'js'];

rmSync(TUJUAN, { recursive: true, force: true });
mkdirSync(TUJUAN, { recursive: true });
for (const f of BERKAS) {
  const asal = join(AKAR, f);
  if (existsSync(asal) && statSync(asal).isFile()) cpSync(asal, join(TUJUAN, f));
}
for (const d of FOLDER) {
  const asal = join(AKAR, d);
  if (existsSync(asal)) cpSync(asal, join(TUJUAN, d), { recursive: true });
}
console.log('www/ siap: ' + BERKAS.length + ' berkas + ' + FOLDER.join(', '));
