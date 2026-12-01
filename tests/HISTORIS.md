# Suite Historis (ekspektasi sudah disuperseded)

Suite berikut ditulis untuk keadaan UI **versi lama**. Kegagalannya **bukan regresi**,
melainkan karena permintaan berubah (mis. filter Pengeluaran dihapus, judul diganti, ikon diganti).
Jangan "memperbaiki" aplikasi demi membuat suite ini hijau — perbarui **ekspektasi ujinya** bila perlu.

| Suite | Alasan sudah usang |
|---|---|
| `cashflow-b6-verify.mjs` | UI batch 6 (label/menu lama) |
| `cashflow-b8-verify.mjs` | UI batch 8 (judul & kartu lama) |
| `cashflow-b9-verify.mjs` | UI batch 9 (judul "Histori Menabung" lama) |
| `cashflow-b10-verify.mjs` | UI batch 10 (filter lama masih ada) |
| `cashflow-b11-verify.mjs` | UI batch 11 (kartu net worth belum kuning emas) |
| `cashflow-chart-verify.mjs` | grafik lama sebelum perbaikan skala & rentang |
| `cashflow-crossdevice-test.mjs` | skenario lintas perangkat versi awal (sebelum tombstone) |
| `cashflow-r2-verify.mjs` | ekspektasi rilis r2 (sudah digantikan) |
| `cashflow-range-verify.mjs` | filter rentang lama di halaman Pengeluaran (kini dihapus) |
| `cashflow-savings-reports-verify.mjs` | ikon & label lama (celengan ayam, judul laporan lama) |
| `cashflow-ui-verify.mjs` | tata letak UI versi awal |

## Suite inti (WAJIB hijau)

```bash
npm run test:core      # hanya suite inti (cepat & relevan dengan keadaan aplikasi sekarang)
npm run test:browser   # SEMUA suite (termasuk historis)
```

Daftar suite inti:

- `cashflow-audit-final-verify.mjs`
- `cashflow-audit-integrity-verify.mjs`
- `cashflow-dup-verify.mjs`
- `cashflow-dup-probe.mjs`
- `cashflow-p0-verify.mjs`
- `cashflow-p0fix-verify.mjs`
- `cashflow-p0-probe.mjs`
- `cashflow-mobile-parity-verify.mjs`
- `cashflow-mobile-only-verify.mjs`
- `cashflow-home-verify.mjs`
- `cashflow-home-bold-verify.mjs`
- `cashflow-expense-page-verify.mjs`
- `cashflow-reports-donut-verify.mjs`
- `cashflow-reports-split-verify.mjs`
- `cashflow-savings-chart-verify.mjs`
- `cashflow-histori-edit-final.mjs`
- `cashflow-history-edit-verify.mjs`
- `cashflow-breakdown-verify.mjs`
- `cashflow-txtable-verify.mjs`
- `cashflow-revisi4b-verify.mjs`
- `cashflow-revisi5-verify.mjs`
- `cashflow-b12-verify.mjs`
- `cashflow-b13-verify.mjs`
- `cashflow-b15-verify.mjs`
- `cashflow-b16-verify.mjs`
- `cashflow-b17-verify.mjs`
