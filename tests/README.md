# tests/ — Suite verifikasi CashFlow

Folder ini memuat **bukti uji** aplikasi. Semuanya deterministik dan **tidak menyentuh data produksi**:
setiap suite menyalakan browser headless, memasang **server tiruan (mock GAS)** di dalam halaman, dan
memakai data contoh.

## Menjalankan

```bash
npm run test:browser          # semua suite (menyalakan server statis sendiri)
node tests/run-all.mjs dup    # hanya suite yang namanya memuat "dup"
node tests/browser/cashflow-dup-verify.mjs   # satu suite (server statis harus jalan: node server.js)
```

Prasyarat: **Node.js 18+** dan **Google Chrome**. Bila Chrome tidak di lokasi standar:

```bash
# Windows (PowerShell)
$env:CHROME_PATH='D:\Program Files\Google\Chrome\Application\chrome.exe'
# macOS/Linux
export CHROME_PATH=/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome
```

## Suite utama (yang paling penting)

| Suite | Yang dijamin |
|---|---|
| `cashflow-audit-final-verify.mjs` | Integritas: 1 submit = 1 transaksi, hapus benar-benar terhapus, tombstone lintas perangkat, offline→online tepat sekali, backup/restore |
| `cashflow-dup-verify.mjs` | Anti-duplikasi (klik cepat, timeout, retry, reload) |
| `cashflow-p0-verify.mjs` | Data tidak hilang saat pull dari server |
| `cashflow-mobile-parity-verify.mjs` | Paritas fitur di 360/390/414 px |
| `cashflow-mobile-only-verify.mjs` | Tombol utuh di HP, label, batas belanja akurat |
| `cashflow-home-verify.mjs` / `cashflow-home-bold-verify.mjs` | Kartu Total Kekayaan Bersih (warna, bold, teks) |
| `cashflow-expense-page-verify.mjs` | Struktur halaman Pengeluaran (tanpa filter) |
| `cashflow-reports-donut-verify.mjs` | Donut 4 komponen + warna tepat |
| `cashflow-reports-split-verify.mjs` | Kartu Ringkasan terpisah dari Indikator |
| `cashflow-savings-chart-verify.mjs` | Tinggi batang tabungan proporsional nominal |
| `cashflow-histori-edit-final.mjs` | Tabel histori + Edit/Hapus |
| `cashflow-revisi4b-verify.mjs` / `cashflow-revisi5-verify.mjs` | Grafik pemasukan & revisi UI terakhir |

Uji non-browser (tanpa Chrome) ada di `test/`: `node --test test/core.test.mjs`, dsb.
