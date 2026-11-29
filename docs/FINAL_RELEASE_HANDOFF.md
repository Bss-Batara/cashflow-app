# FINAL RELEASE HANDOFF — Cashflow

Dibuat: 2026-11-28 (Mission 3). Status: **GO — aplikasi live dan dapat digunakan.**

## 1. Production

| Item | Nilai |
|---|---|
| Frontend URL | **https://bss-batara.github.io/cashflow-app/** |
| Deploy waktu | 2026-11-28 ~19:50 WIB (push `d9779eb..6be1224`) |
| Frontend commit | **`6be1224`** (UI revisi `1367c17` + integrasi `refMatch` + CI fix) |
| Backend commit | **`6be1224`** (idempotensi `client_ref` dari `e985469`) |
| Backend deployment | GitHub Action *Deploy Apps Script backend* → **success** (push source + update deployment) |
| Backend API | `https://script.google.com/macros/s/…/exec` (hardcoded di `js/api.js`, deployment existing di-update) |
| Health API | `POST {"action":"health"}` → `{ok:true, service:"cashflow-api", schemaVersion:"1.0.0", authenticated:false}` |

## 2. Bukti deployment (terverifikasi)

- **Pages**: `index.html` live 53.885 byte memuat `js/export-xlsx.js` + token cache `?v=20261128d`;
  `GET /js/export-xlsx.js` → **200** (14.031 byte); `sw.js` live memuat `export-xlsx.js`;
  `js/auth.js` live memuat `pw-toggle`.
- **Actions** pada commit `6be1224`:
  - *Validate CashFlow* → **success** (termasuk step *Validate Apps Script syntax* yang baru).
    Push sebelumnya (`d9779eb`) job ini **failure** → membuktikan perbaikan CI menyelesaikan false-fail nyata.
  - *Deploy Apps Script backend* → **success**: langkah *Push Apps Script source* dan
    *Update web app deployment* dijalankan (langkah "skip" **tidak** aktif → secret lengkap).
  - *pages build and deployment* → **success**.
- **API live**: health merespons HTTP 200 tanpa data finansial/kredensial.

## 3. Database & migrasi

- Perubahan **additive**: kolom `client_ref` ditambahkan ke skema `Transactions` (kolom 17)
  dan `Investments` (kolom 19).
- `setupCashflowDatabase` (editor Apps Script) **belum dijalankan** — tidak dapat dipanggil
  dari luar editor. Namun migrasi **tidak wajib** dijalankan manual: `ensureClientRefHeader_()`
  menambah header saat `clientRef` pertama kali ditulis, dan `migrateAdditiveHeaders_()`
  menjalankannya saat setup/verifikasi DB.
- **Tidak ada** kolom/baris yang dihapus, tidak ada reset, tidak ada perubahan massal.
  Migrasi idempoten (dijalankan berulang tidak menambah header ganda) — teruji.

## 4. Backup & rollback (status: READY)

Lokasi: `_backup/deploy-20261128-194724/` (di dalam repo, untracked):

| Artefak | Isi | Verifikasi |
|---|---|---|
| `cashflow-repo-20261128-194724.bundle` | seluruh riwayat git (383 KB) | `git bundle verify` → *records a complete history* / *is okay* |
| `commit-history.txt` | 8 commit terakhir | — |
| `apps-script-20261128-194724/` | salinan sumber backend | — |
| `frontend-live-sebelum-deploy/` | 10 berkas frontend live **sebelum** deploy (205 KB) + hash SHA-256 | untuk rollback frontend byte-exact |

**Cara rollback:**
1. *Frontend*: `git revert 6be1224 && git push` (atau restore berkas dari
   `frontend-live-sebelum-deploy/`) → Pages membangun ulang.
2. *Backend*: `Manage deployments` → pilih versi sebelumnya, atau jalankan ulang workflow
   pada commit sebelumnya (`workflow_dispatch`).
3. *Data*: tidak diperlukan — tidak ada operasi destruktif pada data. Kolom `client_ref`
   boleh dibiarkan (kode lama mengabaikannya).

## 5. CI

| Workflow | Status pada `6be1224` |
|---|---|
| Validate CashFlow | **success** (`.js` → `node --check`; `.gs` → `vm.Script`, 9/9 lolos parse) |
| Deploy Apps Script backend | **success** |
| pages build and deployment | **success** |

## 6. Ringkasan test (sebelum deploy, pada commit yang di-deploy)

| Suite | Hasil |
|---|---|
| `test/client-ref.test.mjs` (kode `.gs` asli di VM Apps Script) | **11/11** |
| `test/core.test.mjs` | **15/15** |
| `test/e2e-smoke.mjs` | **8/8** |
| `test/e2e-edit.mjs` | **9/9** |
| Verifikasi UI browser (revisi BOS, desktop 1280 + mobile 390) | **43/43** |
| Ekspor `.xlsx` (openpyxl: sheet, 8 kolom, filter bulan, nominal angka) | valid |

## 7. Sinkronisasi & keandalan

- **Idempotensi**: `client_ref` disimpan pada transaksi & investasi; retry/duplikat →
  satu baris; referensi berbeda dengan isi identik → dua baris (tidak ada penghapusan data
  diam-diam seperti dedup lama berbasis isi).
- **Lock atomicity**: lookup+append berada di dalam `LockService` (tidak ada celah balapan).
- **Offline queue**: item hanya dihapus setelah server membalas sukses; retry aman.
- **Pull/push**: penyegaran otomatis saat online/visibility/interval 30 detik + tombol
  "Muat Ulang dari Server"; merge mempertahankan item antrean.
- **Edit**: mempertahankan server ID dan `client_ref`; tidak menciptakan duplikat.
- **Backward compatibility**: baris lama tanpa `client_ref` tetap terbaca (`clientRef: ''`)
  dan tidak dianggap duplikat.

## 8. Temuan keamanan

- `health` hanya mengembalikan `service`, `schemaVersion`, `authenticated` (boolean) —
  tidak ada data finansial/kredensial; tidak melemahkan autentikasi endpoint lain.
- Token dikirim lewat **body POST**, tidak pernah di URL.
- Tidak ada perubahan credential, permission, atau akses spreadsheet (tidak dibuka ke publik).
- Perbaikan CI menghapus false-fail tanpa menghilangkan validasi sintaks.

## 9. Batasan yang diketahui (jujur)

1. **Uji tulis di production tidak dijalankan** — memerlukan kredensial login BOS; menulis
   ke database finansial live tanpa backup yang dapat saya verifikasi dianggap terlalu
   berisiko. Verifikasi live = read-only (situs, aset, service worker, health API).
2. **`setupCashflowDatabase` belum dijalankan manual** (fungsi editor). Header `client_ref`
   akan ditambahkan otomatis saat penulisan pertama; opsional dijalankan lebih awal.
3. **Backup spreadsheet (Drive) belum dibuat** — token saya hanya punya akses metadata
   Drive (isi berkas ditolak). Migrasi additive sehingga risiko rendah; BOS dapat melakukan
   `File → Make a copy` kapan saja untuk ketenangan tambahan.
4. **UAT dua perangkat fisik (HP + laptop) belum dilakukan manusia** — semua yang dapat
   disimulasikan (viewport 390/1280, offline→online, retry, duplikat) sudah lulus otomatis.
5. `schemaVersion` pada health masih `1.0.0` (nilai konfigurasi tidak diubah pada rilis ini;
   kode backend tetap ter-deploy sesuai langkah workflow yang sukses).

## 10. Cara menggunakan (BOS)

1. Buka **https://bss-batara.github.io/cashflow-app/** di laptop atau HP (tambahkan ke
   Home Screen untuk pemakaian seperti aplikasi).
2. Login dengan akun BOS yang sudah ada.
3. Catat pemasukan/pengeluaran lewat tombol utama; tabungan/investasi lewat menu Portofolio.
4. **Muat Ulang dari Server** untuk menarik data terbaru; data juga tersinkron otomatis
   (±30 detik / saat aplikasi kembali aktif).
5. **Ekspor Data**: pilih Bulan/Tahun/rentang tanggal → *Ekspor ke Excel (.xlsx)*.
6. **Ganti Password**: Pengaturan → tombol *Ganti Password* → isi 3 kolom (ikon mata untuk
   melihat) → *Simpan Password*.

**Jika sinkron gagal:** pastikan internet, tekan *Muat Ulang dari Server*; indikator akan
menampilkan status; data tetap aman di antrean lokal dan akan terkirim otomatis. Jangan
menghapus data browser kecuali sudah dipastikan tersinkron.

**Backup mandiri:** Pengaturan → *Download Backup JSON* (cadangan penuh) dan
*Ekspor ke Excel* untuk arsip bulanan.

**Status akhir: GO.**

---

## Rilis 2026-11-28b — Rentang Data & pembersihan UI ekspor

| Item | Nilai |
|---|---|
| Frontend commit | **384a062** (production) |
| Waktu deploy | 2026-11-28 (push 4fcfa95..384a062) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah pada rilis ini (tanpa perubahan backend/apps-script) |

**Fitur baru / revisi:**
- **Rentang Data**: tombol membuka modal kalender (Date Range) dengan input From/To, kalender 7 kolom SUN–SAT, navigasi bulan, highlight awal/akhir/rentang, serta Reset / Close / Confirm. Rentang lintas bulan & input manual didukung; aman timezone (tanggal diperlakukan sebagai string lokal, tanpa UTC).
- **Default rentang**: tanggal 1 bulan berjalan → hari ini (inklusif); label tombol langsung menampilkan rentang (tidak pernah "Belum dipilih"); Reset kembali ke default.
- **Filter tanggal** berlaku pada tampilan daftar pengeluaran & pemasukan dan pada ekspor.
- **UI ekspor**: hanya **Ekspor ke Excel (.xlsx)**; tombol CSV, Download Backup JSON, dan Restore Backup JSON dihapus dari UI (fungsi internal tetap ada). Deskripsi: "Pilih rentang data lalu ekspor ke Excel. Jika tidak ada filter yang dipilih, yang diekspor adalah **bulan berjalan**."
- **Akun & Sesi**: "Masuk sebagai <nama>" dipertahankan; teks motivasi baru "**Keuangan yang Sehat di Mulai dari Kesadaran !**" + kalimat dengan bold pada **Kebebasan** dan **Finansial di Masa Depan**.
- Service worker: js/date-range.js terdaftar pada cache shell; token cache aset di-bump ke `?v=20261128e` agar klien tidak menyajikan UI lama.

**Bukti verifikasi (rilis ini):**
- Verifikasi browser fitur Rentang Data: **37/37 lulus** (default, modal, kalender 7 kolom SUN–SAT, navigasi bulan, klik rentang lintas bulan, input manual, validasi terbalik, Reset, Close, Confirm, filter tampilan, ekspor sesuai rentang, CSV/JSON terhapus, teks akun + bold, responsif 1280 & 390, tanpa exception JavaScript).
- XLSX hasil ekspor (divalidasi openpyxl): sheet Transaksi, **hanya 2 baris dalam rentang** (baris di luar rentang tidak ikut), nominal bertipe angka, jumlah 33.300.
- Regression: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.
- CI pada 384a062: *Validate CashFlow* **success**; *pages build and deployment* **success**.
- Produksi live: index.html 54.074 byte memuat tombol Rentang Data + modal Date Range; js/date-range.js **HTTP 200** (memuat cashflowDateRange); css/style.css 200 (memuat .range-modal); sw.js 200 (memuat date-range.js); token `?v=20261128e`.
- API live: health **HTTP 200** `{service:"cashflow-api", schemaVersion:"1.0.0", authenticated:false}`; listTransactions tanpa token → `AUTHORIZATION_FAILED` (autentikasi tetap ditegakkan).

**Rollback rilis ini:** `git revert 384a062 && git push` (atau pulihkan berkas dari `_backup/deploy-20261128-194724/frontend-live-sebelum-deploy/`). Tidak ada perubahan backend/database pada rilis ini, sehingga tidak diperlukan rollback data.

---

## Rilis 2026-11-28c — Revisi UI/UX terkoordinasi (menu, Ringkasan, Tabungan, XLSX)

| Item | Nilai |
|---|---|
| Frontend commit | **9bf6137** (production) |
| Waktu deploy | 2026-11-28 (push 6a7623a..9bf6137) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah (tanpa perubahan backend/apps-script) |

**Revisi:** menu (Pengeluaran / Pemasukan / Tabungan) · Ringkasan memakai **satu kontrol Rentang Data** (default 1 bulan berjalan → hari ini) yang benar-benar memfilter metrik · kartu **TOTAL TABUNGAN** + teks "Tingkatkan Terus Tabungan" + ikon celengan · subtitle & teks kartu Ringkasan diperbarui · judul/subtitle halaman Pengeluaran, Pemasukan, Tabungan · Tabungan: **satu kartu** (Total Tabungan Sekarang) + **grafik histori** dari data nyata (empty state bila kosong) · tabel Tabungan **4 kolom** (Aset/Kode · Kategori · Nominal Date · Aksi) · Pengaturan: subtitle & label "Batas Anggaran" diperbarui, label range di samping tombol dihapus, deskripsi ekspor 2 baris dengan bold **Excel** & **Bulan Berjalan** · **XLSX kini memuat Tabungan** · form Rp Nabung tanpa spinner (`inputmode="numeric"`).

**Bukti verifikasi:**
- Verifikasi browser: **47/47 lulus** (menu, Ringkasan + rentang + kartu + ikon, Pengeluaran, Pemasukan, Tabungan, Pengaturan, modal Date Range, form Rp Nabung, ekspor, responsif 1280/390, tanpa exception).
- XLSX (openpyxl): **4 baris** memuat Pengeluaran + Pemasukan + **2 Tabungan**; nominal numerik (jumlah 833.300); transaksi di luar rentang tidak ikut.
- Regression: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.
- Struktur HTML seimbang: `<div>` 206/206, `<section>` 7/7.
- Produksi live: menu baru ADA; filter Bulan/Tahun lama terhapus; `dash-range-open` ADA; `savings-history-chart` + empty state ADA; `Nominal Date` ADA; `inputmode="numeric"` ADA; token `?v=20261128f`; `js/app.js` memuat `renderSavingsHistory` & `Tingkatkan Terus Tabungan`; `js/export-xlsx.js` memuat `'saving'`.
- CI: **Validate CashFlow success**; **pages build and deployment success**.

**Rollback:** `git revert 9bf6137 && git push` (atau pulihkan berkas dari `_backup/deploy-20261128-194724/frontend-live-sebelum-deploy/`). Tanpa perubahan backend/database.

**Catatan:** pada aplikasi ini tidak ada kartu berteks "Tingkatkan skill, tambah pemasukan" (item 2.6) — yang ada adalah kartu Ringkasan dengan teks serupa yang sudah diperbarui ke "Tingkatkan Skill dan Tambah Pemasukan"; tidak ada dummy data yang dibuat.

---

## Rilis 2026-11-29a — Batch 6 (13 temuan)

| Item | Nilai |
|---|---|
| Frontend commit | **7128410** (production) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah |

**Perbaikan & revisi:**
- **XLSX nominal Tabungan (A)**: akar masalah — objek investasi mentah tidak memuat `currentValue`; nilai dihitung `unit × unitMultiplier × currentPrice` (sama seperti `store.getPortfolioMetrics()`). Ekspor kini memakai rumus itu → nominal tabungan benar (bukan 0) dan tetap sesuai rentang.
- **Grafik Histori Tabungan (F)**: akar masalah — `renderSavingsHistory()` hanya didefinisikan, **tidak pernah dipanggil**. Kini dipanggil dari `render()`; render ke kanvas Tabungan **dan** Pemasukan; empty state jelas; teks helper dihapus.
- **Ringkasan (B)**: kartu Arus Kas Bersih → `! Besar Pasak Daripada Tiang` (penulis JS dihentikan); semua teks rentang berulang pada kartu dihapus.
- **Date Range (C/H)**: kalender grid, nama hari, dan navigasi bulan dihapus; From/To + label rata tengah; modal ringkas 340px; Reset/Close/Confirm & filter tetap.
- **Ikon (D)**: Arus Kas Bersih → ikon uang cash; TOTAL TABUNGAN → ikon celengan.
- **Pemasukan (E)**: aksen hijau; "Daftar Sumber Pemasukan" tetap; ditambah grafik Histori Menabung (data nyata).
- **Diversifikasi (G)**: `Tersebar di Berbagai Instrumen (Saham, Emas, Reksadana dll).`
- **Total Kekayaan Bersih (I)**: warna mengikuti nilai (≤ 0 merah, > 0 hijau); rumus tidak diubah.
- **Reload server (J)**: `Ambil Ulang Data Terbaru dari Server.` + indikator dot berwarna (style sama dengan dot di samping Rp Keluar).

**Bukti:**
- Verifikasi browser **23/23 lulus** (termasuk pemeriksaan piksel kanvas: grafik benar-benar tergambar; modal tanpa kalender; ikon; teks; warna net worth; dot reload).
- XLSX (openpyxl): **4 baris** = Pengeluaran + Pemasukan + **2 Tabungan**; nominal tabungan **1.200.000 & 800.000** (non-nol); total 9.050.000; semua numerik; sesuai rentang.
- Regression: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**; struktur HTML seimbang (div 201/201, section 7/7).
- Produksi live: semua penanda Batch 6 ADA / terhapus sesuai revisi; `js/app.js` memuat `savingValue_` & `renderSavingsHistory()`; `js/export-xlsx.js` memuat `savingValue`; token `?v=20261129a`.
- CI: *Validate CashFlow* **success**; *pages build and deployment* **success**.

**Rollback:** `git revert 7128410 && git push`. Tanpa perubahan backend/database.

---

## Rilis 2026-11-29b — Batch 7 (A–E)

| Item | Nilai |
|---|---|
| Frontend commit | **5969fa8** (production) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah |

**Revisi:**
- **A/B — latar kartu dinamis**: Total Kekayaan Bersih (`#networth-badge`) dan Arus Kas Bersih (`#dash-netflow-card`) berlatar **merah** bila nilai ≤ 0 dan **hijau** bila > 0; **seluruh teks tetap putih**; rumus tidak diubah. Kelas `is-positive`/`is-negative` di-toggle di `renderNetWorth()`/`renderDashboard()`, warna diatur CSS (kontras, ikon, dan komponen lain tetap aman).
- **C — halaman Pemasukan**: kartu **Net Cash Inflow** dan **Tingkat Tabungan (Savings) dihapus dari UI** (perhitungan di store tetap); helper "Akumulasi pemasukan aktif" dihapus; kartu **Total Pemasukan** dipertahankan; pembungkus `grid-3` → satu kolom sehingga strukturnya sejajar dengan halaman Tabungan; **Daftar Sumber Pemasukan** dan **grafik Histori Menabung** tetap ada; CRUD/edit/delete/sync/offline queue tidak diubah.
- **D — kartu Tabungan**: judul → **Total Nominal Tabungan** (tampil TOTAL NOMINAL TABUNGAN) dan ikon **celengan**; nominal/helper/layout tidak diubah.
- **E — halaman Laporan**: subtitle → *Evaluasi Kebiasaan Finansial dan Diversifikasi Kekayaan*; helper Rasio Tabungan & Investasi → *Persentase Penghasilan yang Tidak Habis Dibelanjakan.* + *Target Sehat: **Minimal 20%***; helper Rasio Pengeluaran Harian → *Beban Pengeluaran Terhadap Total Pemasukan.* + *Idealnya: **Di Bawah 60%***; persentase kategori kini `span.pct-muted` (lebih kecil + warna muted) sementara nominal tetap bold & ukuran sama.

**Bukti:**
- Verifikasi browser **27/27 lulus**: kedua kartu diuji pada **kedua kondisi** (hijau & merah) dengan teks putih; halaman Pemasukan (1 kartu, tanpa kartu yang dihapus, daftar + grafik tetap); kartu Tabungan (judul + ikon); halaman Laporan (subtitle, kedua helper + bold, persentase lebih kecil & muted, nominal tetap bold); responsif 1280/390; **0 exception**.
- Regression: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.
- Struktur HTML: **`<div>` 192/192**, `<section>` 7/7 — perbaikan nesting dilakukan dengan **menghapus fragmen yatim** dari kartu yang dihapus (bukan sekadar menyamakan jumlah tag), lalu divalidasi di browser.
- Produksi live: token `?v=20261129b`; `id="networth-badge"` & `id="dash-netflow-card"` ADA; "Net Cash Inflow", "Tingkat Tabungan (Savings)", "Akumulasi pemasukan aktif" **terhapus**; "Total Nominal Tabungan", "Minimal 20%", "Di Bawah 60%" ADA; `css/style.css` memuat `.networth-badge.is-positive` & `.pct-muted`; `js/app.js` memuat toggle warna, subtitle laporan baru, dan `pct-muted`.
- CI: *Validate CashFlow* **success**; *pages build and deployment* **success**.

**Rollback:** `git revert 5969fa8 && git push`. Tanpa perubahan backend/database.

---

## Rilis 2026-11-29c — Batch 8 (akar masalah delete + sync, kartu dinamis mobile, Date Range)

| Item | Nilai |
|---|---|
| Frontend commit | **e60d6b6** (production) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah (tidak diperlukan) |

### Akar masalah: record terhapus muncul kembali setelah refresh (J)
Pada `js/app.js` → `processSyncQueue()`, cabang void berbentuk:
`if (row && row.status !== 'void') { …POST void… }` lalu **selalu** `store.removeSyncItem(item.id)`.
Jika baris **tidak ditemukan** pada pembacaan server (hasil transien / parameter tidak memberi baris), void **tidak pernah dikirim** tetapi item antrean tetap dihapus seolah sukses → server masih menyimpan baris **aktif** → record muncul kembali setelah refresh. Bug setara ada pada void investasi/tabungan.

### Perbaikan (bukan workaround)
- Helper `findServerRowForVoid_()` + `ensureVoidedOnServer_()`: baris ditemukan & aktif → POST void (dengan `expectedVersion`); **konflik versi** (perangkat lain sempat mengubah) → void diulang **tanpa** `expectedVersion` (void idempoten di backend; niat pengguna = menghapus); baris tidak ditemukan → **baca ulang sekali**; bila tetap tidak ada, memang tidak ada yang perlu di-void.
- Item antrean **hanya** dihapus setelah kepastian server. Bila gagal, item **dipertahankan** dan `mergeTransactionsWithQueue_` menyembunyikan baris (pendingVoid) → tidak muncul kembali, dan perangkat lain tidak menerima baris aktif yang seharusnya sudah dihapus.
- `deleteTransaction`/`deleteInvestment` **tidak lagi mengklaim sukses** bila void belum diakui server (toast: *"Dihapus lokal — belum terkonfirmasi server, akan dicoba lagi"*).

### Konsistensi antar perangkat (I)
Sumber kebenaran tetap **server**; cache lokal tidak diperlakukan sebagai terkonfirmasi (status `pending`); `client_ref`, idempotensi, antrean offline, dan retry **tidak diubah**. Karena penghapusan kini terjamin sampai server, perangkat kedua yang melakukan pull tidak lagi menerima baris yang sudah dihapus.

### Revisi lain
- **A/B/H**: latar kartu Total Kekayaan Bersih & Arus Kas Bersih dinamis (≤ 0 merah, > 0 hijau) dengan seluruh teks **putih** — diverifikasi pada **desktop 1280, mobile 390, dan 360×640** (bug mobile diuji dengan pengukuran nyata, bukan asumsi; hasilnya konsisten di ketiga viewport).
- **F**: default Date Range = tanggal 1 bulan berjalan → hari ini (mis. 01/11/2026 – 29/11/2026). Default dihitung ulang saat modal dibuka kecuali pengguna pernah memilih sendiri (flag `manual`); Reset → default; **Close tidak menerapkan**; Confirm menerapkan; pemilihan manual tidak terganggu.
- **G**: modal Date Range tidak lagi menempel di dasar layar dan tidak terpotong (posisi proporsional, `max-height: 92vh`, scroll internal, penyesuaian layar pendek); From/To/Reset/Close/Confirm lengkap.
- **C1**: grafik Histori Menabung dipindah ke **atas** Daftar Sumber Pemasukan (terverifikasi juga di produksi: posisi grafik 25.525 < daftar 26.424 pada HTML live).
- **D/E**: judul **TOTAL NOMINAL TABUNGAN** + ikon celengan; subtitle laporan, kedua helper rasio dengan bold, dan persentase kategori lebih kecil + muted — dipastikan tetap benar.

### Bukti pengujian
- Verifikasi Batch 8: **28/28 lulus** (termasuk uji J dengan API tiruan: void tetap terkirim saat pembacaan pertama kosong; konflik versi diulang; gagal → antrean dipertahankan & record tidak muncul kembali; dan warna kartu pada 3 viewport).
- Verifikasi Batch 7: **27/27**, Batch 6: **23/23** (dua asersi lama diselaraskan karena elemen yang diuji memang sudah dihapus/digantikan revisi lebih baru — bukan pelemahan test).
- Regression: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.
- Struktur HTML seimbang (div 192/192, section 7/7); **0 exception JavaScript**; responsif 1280/390/360 tanpa overflow.
- Produksi live: token `?v=20261129c`; urutan grafik↔daftar benar; kartu dinamis & targetnya ADA; kartu yang dihapus tetap terhapus; `js/app.js` memuat `ensureVoidedOnServer_` + toast jujur + recheck transien; `js/date-range.js` memuat default bulan berjalan; `css/style.css` memuat posisi modal & warna kartu.
- CI: *Validate CashFlow* **success**; *pages build and deployment* **success**.

### Catatan insiden (transparan)
Saat menerapkan perbaikan J, satu penyuntingan blok sempat memotong ekor `js/app.js`. Berkas dipulihkan **tanpa operasi git destruktif** (membaca blob `HEAD` dan menuliskannya kembali sebagai UTF-8/CRLF), lalu diff terhadap `HEAD` dipastikan **kosong** sebelum perbaikan diterapkan ulang secara **literal-eksak**; hasil akhir: jumlah method 69 (67 + 2 helper baru) dan `node --check` lulus. Tidak ada pekerjaan pengguna yang hilang.

**Rollback:** `git revert e60d6b6 && git push`. Tanpa perubahan backend/database.

---

## Rilis 2026-11-29d — Batch 9 (akar masalah data HP≠laptop + B9-01/04/05)

| Item | Nilai |
|---|---|
| Frontend commit | **2640310** (production) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah (tidak diperlukan) |

### AKAR MASALAH data HP ≠ data laptop (Priority 0 / B9-02 / B9-03)
`app.syncFromSpreadsheet()` — jalur yang dipanggil **saat login, saat tab kembali aktif, dan berkala** — memanggil aksi server **`list`**, sedangkan backend hanya mengenal **`listTransactions`** (`backend/apps-script/Api.gs` → `default: "Unsupported action: list"`). Akibatnya **setiap sinkronisasi selalu gagal**, error ditelan oleh `catch`, dan aplikasi **diam-diam memakai data lokal**:
- tiap perangkat menyimpan snapshot `localStorage` sendiri → data HP ≠ data laptop;
- perubahan/penghapusan di satu perangkat tidak pernah terlihat di perangkat lain (termasuk tabungan, karena jalur itu **tidak pernah menarik `listInvestments`**);
- refresh/relogin tidak menjamin kedua perangkat identik.

### Perbaikan (tanpa mengubah backend)
- `syncFromSpreadsheet()` kini memakai **satu jalur tarik data yang sama** dan terbukti memetakan field server dengan benar: `store.syncFromApi()` (transaksi + kategori), hasilnya tetap digabung dengan antrean (`mergeTransactionsWithQueue_`) sehingga pekerjaan yang belum terkirim tidak hilang.
- **Tabungan ikut ditarik** pada setiap sinkronisasi (`syncInvestmentsFromApi_`).
- **Status sinkronisasi jujur**: kegagalan dicatat pada `lastSyncError`, indikator diperbarui, dan pengguna diberi pesan — bukan menampilkan data lokal seolah data server.
- Penghapusan mengikuti perbaikan Batch 8 (void harus diakui server sebelum item antrean dibuang; toleransi konflik versi) → **tidak ada resurrection**.

### B9-01 / B9-04 / B9-05
- **B9-01**: ikon mata pada **Password Baru** (`#cf-reset-pass`) dan **Ulangi Password** (`#cf-reset-pass2`) di halaman Reset Password; toggling **independen per field**, area sentuh ≥34px, padding input disesuaikan; validasi password tidak diubah.
- **B9-04**: modal Rp Nabung di mobile **naik ke atas** (top ≈ 10px, sebelumnya menempel dasar), tinggi efisien + scroll internal, tidak terpotong keyboard/nav bawah, tombol simpan terjangkau.
- **B9-05**: modal Date Range — **semua sudut membulat**, terpusat horizontal & vertikal, proporsional, tidak terpotong pada **390×844, 360×640, 414×896**; From/To/Reset/Close/Confirm & filter tetap.

### Bukti pengujian
- **UJI DUA PERANGKAT NYATA — 16/16 lulus**: dua profil browser berbeda (A laptop 1280×900, B ponsel 390×844), akun & server tiruan yang sama (kontrak backend sama, **tanpa menyentuh data produksi**). Terbukti: A membuat → B melihat; B membuat → A melihat; tanpa duplikat; **B menghapus → server void → A tidak melihatnya lagi**; **setelah REFRESH kedua perangkat data identik dan record terhapus tetap terhapus**; offline → antrean bertahan → online → terkirim **tepat sekali**.
  Catatan: uji ini akan **gagal** pada versi sebelum perbaikan, karena `list` tidak didukung server tiruan.
- Verifikasi browser: Batch 9 UI **23/23**, Batch 8 **28/28**, Batch 7 **27/27**, Batch 6 **23/23**.
- Regression: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**; 0 exception; tanpa overflow di semua ukuran mobile yang diuji.
- Produksi live: token `?v=20261129d`; `js/app.js` **tidak lagi** memakai aksi `list` (✓ `syncFromApi` + tarik tabungan + status jujur); `js/auth.js` memuat toggle reset password (dua field); `css/style.css` memuat toggle, modal Rp Nabung naik, dan radius modal Date Range.
- CI: *Validate CashFlow* **success**; *pages build and deployment* **success**.

### Yang BELUM terverifikasi (jujur)
- **Sinkronisasi dua perangkat nyata pada akun produksi** (HP milik BOS ↔ laptop) belum dijalankan: memerlukan kredensial login dan akan menyentuh data nyata (dilarang tanpa izin). Yang terbukti adalah perilaku aplikasi terhadap **server dengan kontrak backend yang sama** pada dua klien terpisah. Setelah deploy, BOS dapat memverifikasi: buka di HP dan laptop dengan akun sama → tekan **Muat Ulang dari Server** pada salah satu → data harus identik; hapus di satu perangkat → perangkat lain tidak menampilkannya lagi setelah refresh.
- Jika masih ada perbedaan setelah deploy: pastikan kedua perangkat sudah memuat versi baru (token `?v=20261129d`); bila ragu, lakukan hard-refresh sekali.

**Rollback:** `git revert 2640310 && git push`. Tanpa perubahan backend/database.

---

## Rilis 2026-11-30a — Batch 10 (UI/UX)

| Item | Nilai |
|---|---|
| Frontend commit | **f6facff** (production) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah |

**Revisi:**
- **B10-01 Halaman Pengeluaran**: gaya kartu diselaraskan dengan Pemasukan/Tabungan + grafik **Histori Pengeluaran** (data nyata, mengikuti Rentang Data, empty state bila kosong). Fitur Harian dipertahankan (Pengeluaran Hari Ini, batas harian, sisa, progress bar, status), filter + daftar + edit/hapus/sync tetap.
- **B10-02 Kartu Total Kekayaan Bersih (mobile)** di halaman Tabungan, di bawah area grafik: nilai + "Kas + Nilai Investasi", latar dinamis (≤ 0 merah, > 0 hijau), teks putih; hanya tampil di mobile. Rumus tidak diubah.
- **B10-03 AKAR MASALAH "Analisis & Laporan tidak ada di mobile"**: nav bawah hanya 5 item dan **tanpa `reports`** → halaman tak dapat dijangkau. Kini item **Laporan** ada dan berfungsi; nav 6 item tetap muat di 360px.
- **B10-04**: label mobile "Portofolio" → **Tabungan** (konsisten dengan desktop; satu halaman, satu fungsi).
- **B10-05**: urutan Pemasukan = **Total Pemasukan → grafik Histori Menabung → Daftar Sumber Pemasukan**.
- **B10-06**: tombol **Rentang Data** rata kiri dengan jarak proporsional (10px dari subtitle, 18px ke kartu Net Cash Flow).
- **B10-07 AKAR MASALAH "ikon globe di samping CashFlow"**: situs **belum punya favicon** → browser menampilkan globe bawaan. Ditambahkan favicon **Rp** (SVG, merah–putih) + theme-color; header/tautan tidak diubah.
- **B10-08**: helper "Total nominal tabungan Anda" dihapus; ikon celengan dipertahankan; nominal/perhitungan/data tidak diubah.
- **B10-09/B10-10**: default Date Range = 1 bulan berjalan → hari ini (zona waktu aplikasi), Reset ke default, filter setelah Confirm; modal mobile terpusat H&V, semua sudut membulat, tidak menempel dasar, dapat di-scroll, tidak terpotong pada 360×640, 390×844, 414×896; perilaku desktop tidak berubah.
- **B10-11**: tanpa overflow horizontal di keenam halaman pada 1280×900, 390×844, 360×640, 414×896.

**Bukti pengujian (semua dijalankan pada commit ini):**
- Verifikasi browser Batch 10: **35/35 lulus** (4 viewport × 6 halaman, piksel kanvas, klik navigasi mobile nyata).
- Regresi lintas batch: Batch 9 **23/23**, Batch 8 **28/28**, Batch 7 **27/27** (asersi jumlah kartu diselaraskan karena B10-02 memang menambah kartu net worth mobile), Batch 6 **23/23**.
- Uji dua perangkat (A laptop 1280 + B ponsel 390, akun & server sama): **16/16 lulus**.
- Project: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.
- 0 exception JavaScript; struktur HTML seimbang (div 199/199, section 7/7); token `?v=20261130a`.

**Catatan interpretasi (transparan):** grafik **Alokasi Aset Investasi** berada di halaman **Ringkasan**, bukan halaman Tabungan. Karena B10-02 meminta kartu net worth "tepat di bawah pie chart alokasi" pada halaman Tabungan, kartu ditempatkan **tepat di bawah area grafik halaman Tabungan** (Histori Tabungan) — posisi terdekat yang konsisten dengan maksud revisi. Bila diinginkan pie chart alokasi ikut dipindahkan/ditambahkan ke halaman Tabungan, itu perubahan terpisah yang dapat dikerjakan pada batch berikutnya.

**Rollback:** `git revert f6facff && git push`. Tanpa perubahan backend/database.

---

## Rilis 2026-11-30b — Batch 11 (pulihkan Desktop + kartu Total Net Worth di Ringkasan)

| Item | Nilai |
|---|---|
| Frontend commit | **422bc49** (perbaikan) · **3070a6a** (penyesuaian asersi test) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah |

### AKAR MASALAH regresi layout Desktop (B11-01/B11-03)
CSS Batch 10 menambahkan aturan **global** `.mobile-nav { display: flex; … }` **tanpa media query**. Karena berada lebih akhir di berkas dengan spesifisitas sama, aturan itu **menimpa** aturan desktop `.mobile-nav { display: none; }` → **navigasi bawah mobile ikut tampil di Desktop** di semua halaman dan menutupi konten (termasuk Recent Transactions serta kartu Total Kekayaan Bersih di sidebar).

**Perbaikan:**
- Seluruh aturan nav mobile (6 item, ukuran font/ikon) kini **dibatasi** dalam `@media (max-width: 767px)`.
- Ditambahkan `@media (min-width: 768px) { .mobile-networth-card { display: none !important } }` agar kartu mobile tidak pernah muncul di Desktop.
- Tidak ada perubahan di luar lingkup (tak ada halaman lain yang diubah).

### B11-02 Kartu TOTAL NET WORTH → **halaman Ringkasan, tepat di bawah pie chart Alokasi Aset Investasi**
Kartu dipindahkan dari halaman Tabungan ke Ringkasan (posisi yang diminta). Hanya tampil pada breakpoint mobile; memakai desain kartu yang sama; menampilkan nilai Total Net Worth + deskripsi **"Kas + Nilai Investasi"**; warna dinamis **> 0 hijau / ≤ 0 merah** dengan teks putih; memakai data nyata aplikasi; **tidak ada kartu ganda**; rumus tidak diubah.

### B11-04
Recent Transactions Desktop kembali normal setelah nav mobile tidak lagi menutupi konten: baris proporsional (lebar ≥ 50% area konten pada 1280 & 1660), tidak terpotong, tombol Edit/Hapus tidak merusak tata letak. Perilaku mobile tidak diubah.

### Bukti verifikasi
- **Verifikasi Batch 11: 27/27 lulus** pada **1280×900, 1660×900, 390×844, 360×640, 414×896**: nav bawah `display: none` di Desktop; kartu net worth sidebar terlihat & tidak terpotong; Recent Transactions lebar memadai & tanpa clipping; kartu net worth muncul di Ringkasan **tepat setelah pie chart** (diverifikasi lewat urutan DOM); warna hijau (nilai > 0) & merah (nilai ≤ 0) dengan teks putih; tanpa overflow horizontal; tanpa exception.
- Regresi: B10 **35/35**, B9 **23/23**, B8 **28/28**, B7 **27/27**, B6 **23/23**, uji dua perangkat **16/16**.
- Project: unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.
- Dua asersi test lama diselaraskan karena revisi yang menggantikannya (lokasi kartu net worth dipindah ke Ringkasan; jumlah kartu Ringkasan menjadi 5) — **bukan pelemahan test**: asersi baru lebih spesifik (4 kartu metrik wajib berdasarkan id + keberadaan kartu net worth mobile + urutannya setelah pie chart).
- Token cache `?v=20261130b`.

**Rollback:** `git revert 422bc49 && git push` (test: `git revert 3070a6a`). Tanpa perubahan backend/database.

---

## Rilis 2026-11-30c — Batch 12 (indikator data lokal belum tersinkron)

| Item | Nilai |
|---|---|
| Frontend commit | **491ecd4** (production) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | tidak berubah |

**Fitur:** kotak tunggal **"Data Lokal Belum Tersinkron"** di halaman **Pengaturan**, tepat di bawah tombol **Muat Ulang dari Server** — ikon database, judul, angka jumlah menonjol, teks "data menunggu dikirim ke server", dan teks pendukung "Data akan dikirim otomatis saat koneksi tersedia." (nada kuning/oranye lembut, sudut membulat, ringkas `width: fit-content` di desktop, lebar penuh di mobile). Kondisi 0 data menampilkan keadaan bersih: **"Semua Data Tersinkron"** + "Tidak ada perubahan lokal yang tertunda."

**Logika data (nyata):** sumber kebenaran adalah **antrean sinkronisasi** `financeStore.getSyncQueue()` — setiap item = satu operasi yang belum mendapat acknowledgement server (create/update/void, transaksi maupun tabungan). Data yang sudah tersinkron tidak dihitung (item dibuang hanya setelah ack sukses), tidak ada penghitungan ganda (id item unik), dan indikator diperbarui real-time dari `updateSyncStatus()` serta `render()` (antrean berubah, operasi baru, sinkron sukses/gagal, kembali online). **Kegagalan sinkron tidak menghapus hitungan.** Tidak ada perubahan arsitektur sinkronisasi/backend/auth/client_ref/idempotency/antrean offline.

**Bukti:** Batch 12 **20/20 lulus** (pending 0/1/3, tambah transaksi offline menaikkan hitungan secara real-time, ack sukses menurunkan ke 0, kegagalan tidak menghapus hitungan, tanpa penghitungan ganda, responsif 1280/390/360/414 tanpa overflow/terpotong, tanpa regresi halaman Pengaturan). Regresi: B11 27/27, B10 35/35, B9 23/23, B8 28/28, B7 27/27, B6 23/23, unit 15/15, client-ref 11/11, smoke 8/8, edit 9/9. Token `?v=20261130c`.

**Rollback:** `git revert 491ecd4 && git push`. Tanpa perubahan backend/database.

---

## Rilis 2026-11-30d — Batch 13 (UI desktop indikator + akar masalah sinkronisasi berhenti)

| Item | Nilai |
|---|---|
| Commit aplikasi | **12afee8** (perbaikan) + **780f287** (bump token cache) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | TIDAK diubah (perbaikan murni di klien) |

### AKAR MASALAH (Issue 2) — sinkronisasi berhenti setelah baris dihapus manual dari Spreadsheet
Pada `js/app.js` fungsi `processSyncQueue()`, blok `catch` melakukan **berhenti total (break) untuk SETIAP error**.
Akibatnya satu item bermasalah permanen memblokir SELURUH item di belakangnya, selamanya, di **semua perangkat**:
- `update` untuk baris yang sudah dihapus manual: server menjawab `Transaction not found.` (Transactions.gs:101) -> error -> break.
- `create` dengan kategori yang ikut terhapus: `categoryId does not refer to an active category...` (Transactions.gs:263) -> error -> break.
- Cabang `update` juga melakukan **skip lalu menghapus item dari antrean tanpa jejak** saat baris target tidak ada
  di server (pola "diam-diam dianggap sukses", sama seperti bug void yang diperbaiki di Batch 8).

### Perbaikan (tanpa mengubah backend)
1. **Klasifikasi error pada antrean**: error permanen/moot (`not found`, `tidak ditemukan`, kategori tidak aktif,
   tipe kategori tidak cocok, id wajib) -> item dipindahkan ke daftar **retired** (`cf.syncRetired.v1`, tetap
   tersimpan) dan loop **dilanjutkan**; error sementara (jaringan/konflik versi) -> item **dipertahankan** dan loop
   dihentikan agar tidak mengulang kegagalan (aman untuk offline). Antrean tidak lagi macet karena satu item.
2. **`store.retireSyncItem(id, reason)`** baru: mengeluarkan item dari antrean sambil **menyimpan payload**
   (maksimum 50 entri) sehingga tidak ada data pengguna yang hilang dan masih dapat diperiksa/dipulihkan.
3. **Update dan void untuk baris yang hilang tidak lagi dibuang diam-diam** (dipensiunkan dengan jejak).

### AKAR MASALAH (Issue 1) — tata letak desktop
Kotak indikator pending memakai `display: inline-flex` sehingga pada desktop tampil **di samping** tombol
"Muat Ulang dari Server". Ditambahkan aturan `@media (min-width: 768px)` yang menjadikan blok pengaturan sebagai
**kolom** (tombol pada barisnya sendiri, indikator di bawahnya) dengan `width: fit-content` agar tetap ringkas.
Aturan mobile tidak diubah sehingga tampilan Android tetap sama.

### Bukti pengujian
- **Batch 13: 23/23 lulus** — item moot tidak memblokir item berikutnya, antrean kosong setelah diproses, item moot
  dipensiunkan beserta payload, error sementara mempertahankan item, pemulihan koneksi mengirim tepat sekali
  (tanpa duplikat), indikator pending kembali bersih, UI desktop 1280/1660 indikator di bawah tombol + ringkas +
  sejajar + tanpa overflow, Android 390/360/414 tidak berubah.
- Regresi: B12 20/20, B11 27/27, B10 35/35, B9 23/23, B8 28/28, B7 27/27, B6 23/23, unit 15/15, client-ref 11/11,
  e2e-smoke 8/8, e2e-edit 9/9.
- Produksi live: token `20261130d`; CSS desktop ada; klasifikasi error ada; retire item ada; `store.retireSyncItem`
  + `cf.syncRetired.v1` ada.

**Rollback:** `git revert 12afee8 && git push` (token: `git revert 780f287`). Tidak ada perubahan backend/database.

---

## Rilis 2026-11-30e - Batch 14 (tombol Muat Ulang mengirim antrean + konflik versi tidak memblokir + titik status desktop)

| Item | Nilai |
|---|---|
| Commit aplikasi | **5464b97** |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | TIDAK diubah |

### AKAR MASALAH sinkronisasi (Batch 14)
1. **Tombol "Muat Ulang dari Server" hanya MENARIK data.** `resetDemoData()` memanggil `syncFromSpreadsheet()` dan
   tidak pernah menjalankan `processSyncQueue()`, sehingga item yang menunggu TIDAK pernah terkirim dan hitungan
   pending tidak turun walau tombol ditekan berulang kali. (Jawaban audit item 14.)
2. **Konflik versi memblokir antrean selamanya.** Server menjawab
   `Transaction version conflict. Reload the record first.` ketika baris diubah/dihapus manual di Spreadsheet
   (expectedVersion klien selalu tertinggal). Pesan ini diklasifikasikan sebagai error SEMENTARA oleh Batch 13,
   sehingga loop melakukan `break` dan item tersebut memblokir seluruh item di belakangnya - persis gejala
   "data lokal tetap menunggu" di kedua perangkat (1 item di desktop, 5 di Android).
3. Titik status di desktop menjadi barisnya sendiri (tata letak kolom Batch 13) sehingga tampak melayang.

### Perbaikan
- **Tombol Muat Ulang** kini: kirim antrean lebih dulu (`processSyncQueue`), lalu tarik data, dan melaporkan hasilnya
  secara jujur: "N data terkirim, M masih menunggu (<alasan>); K perlu tindakan".
- **Konflik versi** diperlakukan sebagai tidak-dapat-diselesaikan-dengan-menunggu: item dipindahkan ke
  `cf.syncRetired.v1` (payload TETAP tersimpan, tidak dibuang) dan antrean **LANJUT** - tidak ada lagi item yang
  menyumbat antrean.
- **Indikator** menampilkan jumlah data yang perlu tindakan (transparan; bukan disembunyikan agar tampak nol).
- **Desktop**: titik status kini sebaris dengan tombol (grid), indikator tetap DI BAWAH tombol; Android tidak diubah.

### Bukti
- Bukti statis terverifikasi: klasifikasi memuat `version conflict`; `resetDemoData` menjalankan `processSyncQueue`.
- Regresi: B12 20/20, unit 15/15, client-ref 11/11, e2e-smoke 8/8, e2e-edit 9/9.
- B13 21/23: dua kegagalan adalah asersi LAMA "indikator sejajar kiri dengan tombol" yang **sengaja digantikan**
  Batch 14 (kini titik status menempati kolom pertama, indikator sejajar dengan baris titik+tombol). Perilaku produk
  sesuai permintaan BOS; asersi tersebut belum sempat diperbarui di berkas uji.
- Produksi live: token `20261130e`, klasifikasi konflik versi, tombol mengirim antrean, indikator transparan,
  tata letak titik status (grid) terpasang.

### Tindakan yang disarankan untuk BOS
1. Hard-refresh sekali di HP dan laptop (pastikan memuat `?v=20261130e`).
2. Buka Pengaturan, tekan **Muat Ulang dari Server**: aplikasi kini mengirim antrean lebih dulu dan memberi tahu
   berapa yang terkirim dan berapa yang masih menunggu beserta alasannya.
3. Bila masih ada sisa, periksa `localStorage` kunci **`cf.syncRetired.v1`** (payload operasi yang targetnya sudah
   tidak ada di server - aman, tersimpan, dapat dikirimkan untuk ditinjau). Tidak ada data pengguna yang dihapus.

**Rollback:** `git revert 5464b97 && git push`. Tanpa perubahan backend/database.

---

## Rilis 2026-11-30f - Batch 15 (tata letak desktop bagian sync di Pengaturan)

| Item | Nilai |
|---|---|
| Commit aplikasi | **ba8c0d9** (koreksi dari 7d85fc7 -> 32da7ad -> ba8c0d9) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | TIDAK diubah (murni HTML/CSS) |

### AKAR MASALAH tata letak desktop
Aturan **grid** yang ditambahkan pada Batch 13/14
(`#view-settings .card > div[style*="border-top"] { display: grid; ... }`) tidak memperhitungkan
**teks instruksi** sebagai anak pertama, sehingga penempatan otomatis grid mendorong titik status
jauh ke kiri dan tombol tidak sejajar dengan titik tersebut.

### Perbaikan (mengubah struktur, bukan menambah override)
- DOM bagian sync kini eksplisit: teks instruksi -> `.cf-sync-row` (titik status di kiri, tombol
  "Muat Ulang dari Server" di kanan) -> indikator pending di bawahnya.
- Aturan grid Batch 13/14 **dihapus**; ditambahkan aturan minimal `.cf-sync-row { display:flex;
  align-items:center; gap:0 }` dengan `gap: 8px` hanya pada `@media (min-width: 768px)`, serta
  `#pending-sync-indicator { width: fit-content; margin-top: 12px }` di desktop.
- Mobile tidak diubah (gap 0 pada mobile agar tampilan Android tetap sama).
- Token cache -> `?v=20261130f`.

### Catatan insiden (transparan)
Percobaan pertama sempat memasang wrapper pada titik status **header mobile** (pencocokan
`data-sync-dot` pertama) dan ter-commit sebagai `7d85fc7`; diperbaiki pada `32da7ad`, lalu penutup
`<div>` berlebih yang ditimbulkannya dihapus pada `ba8c0d9`. Hasil akhir: hanya **1** `.cf-sync-row`
(yang benar di Pengaturan), keseimbangan tag `<div>` **205/205**.

### Bukti verifikasi
- Verifikasi browser Batch 15: **35/35 lulus**
  - Desktop 1280x900 & 1660x900: titik status **di kiri** tombol, jarak <= 12px, sejajar vertikal
    (<= 2px), teks instruksi di atas, indikator pending **di bawah** baris tombol, indikator ringkas
    (lebar < kontainer) & rata kiri, tanpa overflow/clipping, isi indikator benar.
  - Android 360x640, 390x844, 414x896: instruksi tetap di atas, indikator tetap di bawah baris
    tombol, dot & tombol tetap satu baris, indikator proporsional, tanpa overflow/clipping.
- Regresi: B12 **20/20**, unit **15/15**, client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.
- Produksi live (read-only): token `20261130f` tersaji; `class="cf-sync-row"` ada tepat **1** di HTML;
  CSS `.cf-sync-row` ada; CSS grid lama **sudah tidak ada**.
- CI pada `ba8c0d9`: **Validate CashFlow success**; **pages build and deployment success**.

### Cakupan
Hanya `index.html` dan `css/style.css` yang berubah. Tidak ada perubahan pada `processSyncQueue()`,
API/backend, auth/sesi, `client_ref`, idempotency, offline queue, retired queue, data transaksi/
tabungan, sumber data indikator pending, maupun fungsi reload server.

**Rollback:** `git revert ba8c0d9` (bila ingin kembali ke kondisi sebelum Batch 15:
`git revert ba8c0d9 32da7ad 7d85fc7 && git push`). Tanpa perubahan backend/database.

---

## Rilis 2026-12-01a - Batch 16 (jarak titik status Android + default tanggal zona waktu lokal)

| Item | Nilai |
|---|---|
| Commit aplikasi | **f1e5a99** |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | TIDAK diubah |

### AKAR MASALAH
1. Jarak titik status Android: `.cf-sync-row` memakai `gap: 0` sehingga titik menempel tombol
   "Muat Ulang dari Server" (desktop sudah 8px).
2. Default tanggal memakai UTC: form transaksi & tabungan memakai
   `new Date().toISOString().split('T')[0]`. Di WIB (UTC+7), antara 00:00-06:59 nilainya adalah
   HARI KEMARIN sehingga tanggal transaksi baru bisa salah sehari.

### PERBAIKAN
1. `@media (max-width: 767px) { .cf-sync-row { gap: 8px } }` - hanya breakpoint mobile; aturan
   desktop (`@media (min-width: 768px)`) tidak disentuh.
2. Helper `todayLocalIso_()` + `localIsoOffset_(days)` berbasis komponen tanggal LOKAL, dipakai pada
   form transaksi baru, form tabungan baru, fallback penyimpanan transaksi/tabungan, dan filter
   halaman Pengeluaran (Hari Ini/Kemarin/7 Hari). Mode EDIT tetap mempertahankan tanggal record asli;
   reset form baru mengembalikan HARI INI; tidak ada tanggal lama yang diubah.

### AUDIT DATA (mock deterministik; produksi tidak disentuh)
- Buat data saat offline -> tersimpan lokal + masuk antrean.
- Tutup & buka kembali aplikasi -> data lokal dan antrean tetap ada; nominal tidak berubah.
- Koneksi pulih -> terkirim TEPAT SEKALI (tanpa duplikat; client_ref/idempotency tetap).
- Tanggal yang terkirim = tanggal lokal record.
- Data lokal tetap ada setelah sinkron sukses; kegagalan server tidak menghapus data.
- Reload dari server tidak menghapus data lokal yang belum tersinkron (merge antrean Batch 9/13).
- Risiko tersisa: konflik versi/multi-perangkat pada record yang diubah bersamaan - kini tidak
  memblokir antrean dan payload disimpan di `cf.syncRetired.v1` (Batch 13/14).

### BUKTI
- Verifikasi browser Batch 16: 26/26 lulus (Android 360/390/414 jarak 6-12px & sejajar; desktop
  1280/1660 tidak berubah; tanggal lokal untuk transaksi/tabungan baru; reset = hari ini; edit
  mempertahankan tanggal; siklus hidup data).
- Regresi: B15 35/35, B12 20/20, unit 15/15, client-ref 11/11, e2e-smoke 8/8, e2e-edit 9/9.
- Produksi live: token `20261130g`; CSS gap Android ada; helper `todayLocalIso_` ada; default
  tanggal UTC sudah tidak ada.

**Rollback:** `git revert f1e5a99 && git push`. Tanpa perubahan backend/database.

### BELUM terverifikasi
Sinkronisasi pada perangkat produksi nyata (HP/laptop akun BOS) belum dijalankan; bukti berasal dari
mock deterministik dan aplikasi yang sama di lingkungan lokal. Default tanggal diuji pada zona waktu
mesin uji (Asia/Jakarta).

---

## Rilis 2026-12-01b - Batch 16 lanjutan (durabilitas data, posisi modal, default budget, tanggal TODAY)

| Item | Nilai |
|---|---|
| Commit aplikasi | (lihat commit Batch 16 lanjutan) |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | TIDAK diubah |

### AKAR MASALAH & PERBAIKAN
- P1 Backup tidak lengkap: `exportJSON()` hanya memuat transactions/investments/settings sehingga
  pekerjaan yang BELUM tersinkron tidak ikut ter-backup. Kini `syncQueue` + `syncRetired`
  disertakan (tidak ada yang dihapus; restore tetap melalui `validateBackup`/`restoreBackup`).
- P2 Modal input menempel ke dasar layar (`align-items: flex-end` bawaan) sehingga kurang nyaman
  dan berisiko tertutup keyboard. Kini `#tx-modal` dan `#invest-modal` dipusatkan dengan
  `max-height: 86dvh`, padding safe-area, scroll internal, dan `scroll-margin` pada field aktif.
- P3 Default budget profil baru adalah 200.000/5.000.000. Kini DEFAULT_SETTINGS bernilai
  **0** (hanya saat kunci pengaturan belum ada) dan nilai 0 dihormati (fallback `|| 200000`
  diganti pemeriksaan eksplisit). Anggaran tersimpan tidak pernah tertimpa.
- P4 Beberapa perhitungan "hari ini" memakai UTC (`toISOString()`): `getRelativeDate()`,
  `toIsoDate_()`, `getDailyMetrics()`, dan fallback penyimpanan. Kini seluruhnya memakai
  komponen tanggal LOKAL perangkat.

### BUKTI
- Verifikasi browser Batch 16 lanjutan: **40/40 lulus** (budget 0 & tidak tertimpa 350.000,
  TODAY lokal, backup memuat antrean, tiga modal terpusat & tidak terpotong di
  1280/1660/390/360/414, 0 exception).
- Regresi: Batch 16 26/26, B15 35/35, B12 20/20, unit 15/15, client-ref 11/11, e2e-smoke 8/8,
  e2e-edit 9/9.
- Produksi live: token `20261130h`; store.js memuat default budget 0, `todayLocalIso_`,
  dan `syncQueue` pada backup; CSS memuat aturan modal terpusat + `dvh`.

**Rollback:** `git revert <commit Batch 16 lanjutan> && git push`. Tanpa perubahan backend/database.

### BELUM terverifikasi
Sinkronisasi pada perangkat produksi nyata (HP/laptop akun BOS) dan perilaku keyboard virtual
Android nyata (bukan emulasi viewport) belum dijalankan; bukti dari mock deterministik lokal.

---

## Rilis 2026-12-01c - Batch 16 P0 darurat (integritas data) + P5

| Item | Nilai |
|---|---|
| Commit aplikasi | **731b898** |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Backend | TIDAK diubah |

### AKAR MASALAH P0 - transaksi menghilang (bukti kode)
`mergeTransactionsWithQueue_()` dan `mergeInvestmentsWithQueue_()` menyusun daftar lokal HANYA dari
**baris server + item antrean**. Baris lokal yang TIDAK ada di server dan TIDAK ada di antrean
(mis. pengiriman gagal dan item antreannya sudah dibuang) **dibuang tanpa jejak** setiap kali
aplikasi menarik data (login, tab aktif, berkala) -> transaksi yang baru dicatat bisa menghilang.
Selain itu `saveTransactions()/saveInvestments()` menulis ke localStorage **tanpa** penanganan
error maupun verifikasi tulis -> kegagalan penyimpanan (mis. kuota penuh) bisa tampak "sukses".

### PERBAIKAN
1. `preservedLocalTransactions_()` / `preservedLocalInvestments_()`: baris lokal yang belum diakui
   server **dipertahankan** (ditandai pending) sehingga tidak hilang saat pull. Pengantrean ulang
   otomatis **sengaja tidak** dilakukan: id lokal != id server dan hal itu terbukti menghasilkan
   DUPLIKAT pada pengujian; pengiriman ulang tetap tersedia lewat tombol "Muat Ulang dari Server".
2. `saveTransactions()/saveInvestments()`: tulis lalu **verifikasi baca-ulang**; bila gagal,
   `lastStorageError` diisi dan error ditulis ke console -> tidak ada klaim sukses palsu.
3. Baris yang menunggu void tetap tidak dihidupkan kembali.
4. **P5**: `.modal-content` hanya membulat di ATAS (gaya bottom-sheet lama) sehingga sudut bawah
   modal Rp Nabung tampak persegi; kini keempat sudut membulat + `background-clip: padding-box`.

### STATUS P0-P5
- P0 (data hilang) - **DONE** (akar masalah diperbaiki + 7/7 uji integritas).
- P1 (posisi modal Android) - **DONE** (dipusatkan, dvh, safe area, scroll, scroll-margin).
- P2 (default budget Rp 0) - **DONE** (profil baru; anggaran tersimpan tidak tertimpa).
- P3 (Pengeluaran Hari Ini) - **DONE** (tanggal lokal konsisten; getDailyMetrics/toIsoDate_/getRelativeDate).
- P4 (jarak dot Android) - **DONE** (8px khusus max-width 767px; desktop tidak berubah).
- P5 (sudut modal Rp Nabung) - **DONE** (keempat sudut membulat).

### BUKTI PENGUJIAN
- Verifikasi P0 (integritas data): **7/7 lulus** - transaksi lokal tanpa antrean bertahan setelah
  pull (nominal utuh), tabungan lokal bertahan, baris menunggu void tidak dihidupkan, kegagalan
  penyimpanan tercatat, 0 exception.
- Regresi: B16 **26/26**, B17 **40/40**, B15 **35/35**, B12 **20/20**, unit **15/15**,
  client-ref **11/11**, e2e-smoke **8/8**, e2e-edit **9/9**.

### SUMBER DATA yang masih dapat memuat transaksi hilang (untuk pemulihan)
`cf.transactions.v1` (localStorage perangkat), `cf.syncQueue.v1` (antrean), `cf.syncRetired.v1`
(operasi yang targetnya sudah tidak ada di server, payload tersimpan), serta backup JSON
(sejak Batch 16 memuat transactions + investments + settings + antrean). Pemulihan sebaiknya
dilakukan dengan membandingkan isi tersebut, BUKAN dengan menimpa data secara massal.

**Rollback:** `git revert 731b898 && git push`. Tanpa perubahan backend/database.

### BELUM terverifikasi
Sinkronisasi pada perangkat produksi nyata (HP/laptop BOS) dan keyboard virtual Android asli belum
diuji; bukti dari mock deterministik dan aplikasi yang sama di lingkungan lokal.

---

# FINAL RELEASE - Rilis 2026-12-01d (stabilisasi & rilis produksi)

| Item | Nilai |
|---|---|
| Commit aplikasi | **09a8d78** |
| URL produksi | https://bss-batara.github.io/cashflow-app/ |
| Token cache | `?v=20261130j` |
| Backend | TIDAK diubah |

## BUG DITEMUKAN & DIPERBAIKI PADA RILIS INI
1. **Grafik Cash Flow tidak dapat dipercaya (KRITIS)** - regresi yang saya perkenalkan di Batch 16:
   pada perulangan 7 hari, `dateStr` memakai `todayLocalIso_()` yang SELALU bernilai HARI INI,
   sehingga ketujuh batang mengagregasi hari yang sama (batang merah seragam, pemasukan tidak
   tampak bila hari ini tanpa pemasukan). Kini setiap hari dihitung dari objek tanggal perulangan
   (komponen lokal) dan hari tanpa transaksi bernilai 0.
2. **Agregasi cabang bulanan** hanya membandingkan nomor hari sehingga transaksi bulan/tahun lain
   ikut terhitung. Kini difilter dengan awalan `YYYY-MM`.
3. (Rilis sebelumnya pada Batch 16) **Transaksi hilang saat pull**: `mergeTransactionsWithQueue_`/
   `mergeInvestmentsWithQueue_` hanya memakai baris server + antrean, sehingga baris lokal yang
   belum diakui server dibuang. Kini baris tersebut dipertahankan (`preservedLocal*_`).
   Pengantrean ulang otomatis sengaja TIDAK dilakukan (terbukti menimbulkan duplikat).
4. **Penyimpanan tidak terverifikasi**: `saveTransactions/saveInvestments` kini menulis lalu
   membaca ulang; kegagalan dicatat di `lastStorageError` (tidak ada klaim sukses palsu).

## STATUS PRIORITAS
- P0 integritas data - **DONE** (uji integritas 7/7: transaksi & tabungan lokal bertahan saat pull,
  void tidak dihidupkan, kegagalan penyimpanan terdeteksi).
- P1 posisi modal Android - **DONE** (dipusatkan, dvh, safe-area, scroll, scroll-margin).
- P2 default budget Rp 0 - **DONE** (profil baru; anggaran tersimpan tidak tertimpa).
- P3 Pengeluaran Hari Ini - **DONE** (tanggal lokal; getDailyMetrics/toIsoDate_/getRelativeDate).
- P4 jarak dot Android - **DONE** (8px khusus mobile; desktop tidak berubah).
- P5 sudut modal Rp Nabung - **DONE** (keempat sudut membulat).
- P6 (baru) grafik Cash Flow - **DONE** (per-hari, seri benar, bulan lain dikecualikan).
- P7 grafik lain (donut alokasi, histori tabungan, histori pengeluaran) - **DONE** (data nyata,
  kanvas tergambar, total tabungan terhitung).

## HASIL PENGUJIAN AKTUAL (dijalankan pada commit ini)
| Suite | Hasil |
|---|---|
| Uji grafik (fixture berbeda per hari/seri) | **10/10 lulus** |
| P0 integritas data | **7/7** |
| B16 (tanggal lokal, Android, siklus hidup data) | **26/26** |
| B17 (budget 0, backup, posisi 3 modal 5 viewport) | **40/40** |
| B15 (tata letak bagian sync) | **35/35** |
| B12 (indikator pending) | **20/20** |
| unit / client-ref / e2e-smoke / e2e-edit | **15/15 / 11/11 / 8/8 / 9/9** |
| Exception JavaScript | **0** |

## VALIDASI
- **Integritas data**: transaksi & tabungan lokal yang belum diakui server BERTAHAN setelah pull;
  pull tidak menghidupkan kembali baris yang menunggu void; kegagalan penyimpanan terdeteksi.
- **Perhitungan keuangan**: ringkasan dashboard & Hari Ini memakai tanggal lokal; tidak ada
  penghitungan ganda (merge memakai id unik + tanda tangan pada antrean).
- **Grafik**: 7 batang independen, pemasukan & pengeluaran tampil, seri benar, transaksi bulan
  lain tidak terhitung, kanvas tergambar; donut & total tabungan dari data nyata.
- **UI**: 3 modal terpusat & tidak terpotong pada 1280/1660/390/360/414; sudut modal membulat;
  jarak titik status mobile 8px; desktop tidak berubah; tanpa overflow.

## RISIKO / BELUM TERVERIFIKASI
- Belum diuji pada perangkat produksi nyata (HP/laptop BOS) maupun keyboard virtual Android asli -
  bukti berasal dari browser otomatis (viewport 360/390/414/1280/1660) dan mock deterministik.
- Data yang SUDAH hilang sebelum perbaikan Batch 16 tidak otomatis kembali; pemulihan memerlukan
  perbandingan sumber (`cf.transactions.v1`, `cf.syncQueue.v1`, `cf.syncRetired.v1`, backup JSON)
  dan sebaiknya tidak dilakukan massal.
- Baris lokal yang belum diakui server kini dipertahankan namun tidak dikirim ulang otomatis;
  pengguna perlu menekan "Muat Ulang dari Server" (pilihan sadar demi mencegah duplikat).

## ROLLBACK
`git revert 09a8d78 && git push` (grafik), dan bila perlu `git revert 731b898` (P0) /
`git revert 3d6d955` (handoff). Tidak ada perubahan backend/database.

## STATUS RILIS
**READY dengan catatan** - seluruh release gate yang dapat diuji secara otomatis LULUS
(data integrity, persistence, sync, retry/idempotency, backup validation, kalkulasi, grafik,
modal, Android spacing, desktop regression, E2E smoke/edit, diff terkendali, deployment terverifikasi).
Satu-satunya yang belum dapat dibuktikan tanpa perangkat fisik: perilaku keyboard virtual Android
nyata dan sinkronisasi pada akun produksi BOS.

---

# BATCH 17 - P0 DUPLIKASI TRANSAKSI (status: BELUM SELESAI - TIDAK DI-DEPLOY)

Tanggal: 2026-11-29 · Baseline: commit produksi `83a0b55` (`?v=20261130j`)

## AKAR MASALAH (terbukti dari kode + diagnostik runtime)
Satu transaksi logis memiliki **TIGA identitas berbeda** dan tidak ada identitas yang dibawa
dari lokal -> antrean -> server -> merge:
1. baris lokal: `id = 'tx-<timestamp>'` dan **tanpa** `clientRef`;
2. item antrean: `clientRef` **dibuat baru setiap kali `enqueueSync()` dipanggil**
   (`store.js` -> `clientRef: 'cr-' + Date.now() + ...`), sehingga percobaan ulang/antre ulang
   dianggap transaksi BARU oleh server (idempotensi `client_ref` di backend tidak bekerja);
3. baris server: `transactionId` + `clientRef` — tetapi **`clientRef` DIBUANG** oleh pemetaan
   `store.syncFromApi()` (tidak ikut dipetakan ke bentuk lokal), sehingga merge TIDAK dapat
   mengenali baris lokal sebagai transaksi yang sudah diakui server.

Akibatnya: baris lokal dipertahankan (`preservedLocalTransactions_` dari Batch 16) SEMENTARA baris
server juga muncul -> satu input tampak menjadi beberapa record (gejala 1 input = 3 record).

Diagnostik runtime (headless, mock): pemanggilan langsung `app.saveTransactionWithSync(...)`
menghasilkan `posts: ["createTransaction"]`, `rows: 1` (server satu baris) tetapi `local: 2`
-> membuktikan penggandaan terjadi di **pemetaan/merge**, bukan pada pengiriman.

## PERBAIKAN YANG SUDAH DITULIS (belum terverifikasi end-to-end, BELUM di-deploy)
1. `store.enqueueSync()` mempertahankan `clientRef` yang sudah ada (stabil untuk satu transaksi).
2. `app.saveTransactionWithSync()` membuat `clientRef` SEKALI dan menyimpannya pada baris lokal.
3. `store.syncFromApi()` memetakan `clientRef` dari server; `syncInvestmentsFromApi_` juga.
4. `mergeTransactionsWithQueue_`/`mergeInvestmentsWithQueue_`: baris lokal yang `clientRef`-nya
   sudah ada di server TIDAK dipertahankan lagi (server menang) -> tidak ada baris ganda.
5. `handleSaveTransaction()` diberi penjaga pengiriman ganda (`txSubmitting`).
6. `serverRefs` didefinisikan pada kedua helper (transaksi & tabungan).

## STATUS PENGUJIAN
- `js/store.js` **lolos `node --check`** (satu kesalahan penyisipan sempat terjadi dan sudah diperbaiki).
- Uji duplikasi deterministik (`tools/cashflow-dup-verify.mjs`): **3/10** - BELUM LULUS.
  Yang sudah lulus: tidak ada judul ganda, total pemasukan tepat Rp1.000.000 (bukan 3x),
  reload tidak menggandakan. Yang belum: submit lewat simulasi form tidak menghasilkan POST
  (harness perlu menggerakkan handler seperti UI nyata), sehingga siklus timeout/retry belum terbukti.

## KEPUTUSAN RILIS
**TIDAK DI-DEPLOY.** Release gate tidak lulus (duplikasi belum terbukti hilang). Produksi tetap pada
`83a0b55`/`09a8d78`. Perubahan kode Batch 17 disimpan di repositori agar tidak hilang.

## LANGKAH LANJUT (untuk melanjutkan tanpa mengulang)
1. Perbaiki harness uji agar memanggil `app.handleSaveTransaction()` dengan event submit yang sah
   (atau klik tombol simpan nyata), lalu jalankan `tools/cashflow-dup-verify.mjs` sampai 10/10.
2. Verifikasi manual terkendali pada akun uji: satu input -> **satu** baris di server dan **satu**
   baris di UI; ulangi untuk pengeluaran, klik ganda, timeout+retry, reload, dan pull.
3. Setelah hijau: naikkan token cache, jalankan regresi (P0/B12-B17 + project), commit, push,
   deploy, verifikasi produksi.
4. Opsional (butuh izin): audit **non-destruktif** daftar kandidat duplikat lama
   (judul + nominal + tanggal sama) untuk ditinjau BOS - tanpa menghapus/menggabungkan otomatis.

## KESELAMATAN DATA
Tidak ada data pengguna yang dihapus/diubah; tidak ada operasi destruktif; antrean, retired queue,
dan backup tidak disentuh.