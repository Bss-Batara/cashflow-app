/**
 * Menjalankan SEMUA suite verifier browser secara berurutan.
 *   - Menyalakan server statis lokal (server.js) di port 3000
 *   - Menjalankan setiap berkas di tests/browser/cashflow-*.mjs
 *   - Mencetak ringkasan lulus/gagal lalu mematikan server
 *
 * Pakai:  node tests/run-all.mjs          (dari folder repo)
 *         node tests/run-all.mjs dup      (hanya suite yang namanya memuat "dup")
 * Env:    CHROME_PATH=<path chrome>       (opsional)
 */
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARG = process.argv[2] || '';
const MODE_CORE = ARG === '--core';
const FILTER = MODE_CORE ? '' : ARG;

// Suite historis (ekspektasi lama) — lihat tests/HISTORIS.md
const HISTORIS = new Set(["cashflow-b6-verify.mjs","cashflow-b8-verify.mjs","cashflow-b9-verify.mjs","cashflow-b10-verify.mjs","cashflow-b11-verify.mjs","cashflow-chart-verify.mjs","cashflow-crossdevice-test.mjs","cashflow-r2-verify.mjs","cashflow-range-verify.mjs","cashflow-savings-reports-verify.mjs","cashflow-ui-verify.mjs"]);
const CORE = new Set(["cashflow-audit-final-verify.mjs","cashflow-audit-integrity-verify.mjs","cashflow-dup-verify.mjs","cashflow-dup-probe.mjs","cashflow-p0-verify.mjs","cashflow-p0fix-verify.mjs","cashflow-p0-probe.mjs","cashflow-mobile-parity-verify.mjs","cashflow-mobile-only-verify.mjs","cashflow-home-verify.mjs","cashflow-home-bold-verify.mjs","cashflow-expense-page-verify.mjs","cashflow-reports-donut-verify.mjs","cashflow-reports-split-verify.mjs","cashflow-savings-chart-verify.mjs","cashflow-histori-edit-final.mjs","cashflow-history-edit-verify.mjs","cashflow-breakdown-verify.mjs","cashflow-create-identity-verify.mjs","cashflow-metric-icons-verify.mjs","cashflow-sync-convergence-verify.mjs","cashflow-savings-sync-verify.mjs","cashflow-encoding-icons-verify.mjs","cashflow-txtable-verify.mjs","cashflow-revisi4b-verify.mjs","cashflow-revisi5-verify.mjs","cashflow-b12-verify.mjs","cashflow-b13-verify.mjs","cashflow-b15-verify.mjs","cashflow-b16-verify.mjs","cashflow-b17-verify.mjs"]);
const suite = readdirSync(join(AKAR, 'tests', 'browser'))
  .filter((f) => f.startsWith('cashflow-') && f.endsWith('.mjs'))
  .filter((f) => !FILTER || f.includes(FILTER))
  .filter((f) => !MODE_CORE || CORE.has(f))
  .sort();

if (suite.length === 0) {
  console.log('Tidak ada suite yang cocok dengan filter: ' + FILTER);
  process.exit(1);
}

console.log('Menyalakan server statis (http://127.0.0.1:3000) ...');
const server = spawn(process.execPath, ['server.js'], { cwd: AKAR, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));

const hasil = [];
for (const f of suite) {
  process.stdout.write('\n=== ' + f + ' ===\n');
  const mulai = Date.now();
  const r = spawnSync(process.execPath, [join('tests', 'browser', f)], { cwd: AKAR, stdio: 'inherit', timeout: 15 * 60 * 1000 });
  const detik = Math.round((Date.now() - mulai) / 1000);
  const ok = r.status === 0;
  hasil.push({ suite: f, ok, detik, historis: HISTORIS.has(f) });
  const tanda = ok ? 'LULUS' : (HISTORIS.has(f) ? 'GAGAL (historis - ekspektasi lama)' : 'GAGAL');
  console.log(tanda + ' (' + detik + 's)');
}

try { server.kill(); } catch (e) { /* sudah mati */ }

console.log('\n================ RINGKASAN ================');
let lulus = 0; let gagalInti = 0;
for (const h of hasil) {
  const label = h.ok ? '[LULUS]' : (h.historis ? '[GAGAL-historis]' : '[GAGAL-INTI]');
  console.log('  ' + label.padEnd(16) + h.suite.padEnd(40) + h.detik + 's');
  if (h.ok) lulus += 1;
  else if (!h.historis) gagalInti += 1;
}
console.log('  Total: ' + lulus + '/' + hasil.length + ' lulus | gagal pada suite INTI: ' + gagalInti);
if (gagalInti === 0 && !MODE_CORE) console.log('  (Kegagalan yang tersisa hanya pada suite historis - lihat tests/HISTORIS.md)');
process.exit(gagalInti === 0 ? 0 : 1);
