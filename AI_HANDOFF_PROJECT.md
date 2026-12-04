# AI_HANDOFF_PROJECT.md — Resume Proyek & Catatan Skill

> **Untuk AI/developer berikutnya.** Dokumen ini merangkum *seluruh* perjalanan pengerjaan
> proyek CashFlow (FinFlow/UangHarian): arsitektur, alur tiap batch, skill & tool yang dipakai,
> aturan wajib, cara menguji, status terkini, dan langkah melanjutkan.
> **Baca dokumen ini lebih dulu sebelum mengubah kode apa pun.**
>
> Terakhir diperbarui: 2026-12-01 · Commit terakhir saat penulisan: `d7856fe` · Token aset web: `?v=20261131e`

---

## 1. Profil Proyek

| Item | Nilai |
|---|---|
| Nama | **CashFlow** (dikenal juga sebagai FinFlow / UangHarian) |
| Jenis | Aplikasi web **statis** (tanpa build step) + backend **Google Apps Script** + database **Google Sheets** |
| Produksi | `https://bss-batara.github.io/cashflow-app/` |
| Repo | `https://github.com/Bss-Batara/cashflow-app` (`main` = produksi) |
| Lokasi lokal | `D:\2026\24_CLOUDE\7_Cashflow-app` |
| Frontend | HTML + CSS + JS klasik (`window.*` global, bukan ES module), **tanpa framework/CDN** |
| Backend | Apps Script (`backend/apps-script/*.gs`), POST `text/plain` + JSON `{action, …}` |
| Identitas login | Google (OAuth di backend), token per request |
| Deploy | `git push origin main` → GitHub Pages + 2 workflow: **Validate CashFlow** & **pages build and deployment** |
| Aplikasi mobile | **PWA** (installable) + **APK Android** hasil build otomatis di GitHub Actions (`Build Android APK`) |
| iOS | PWA via Safari "Tambahkan ke Layar Utama". IPA butuh macOS + Xcode (lihat `MOBILE_BUILD.md`) |

**Prinsip arsitektur yang tidak boleh dilanggar**
1. Satu pintu network: semua panggilan lewat `js/api.js` (`window.CashflowApi`).
2. Offline-first: semua tulis masuk `localStorage` dulu, lalu antrean sinkronisasi mengirim ke server.
3. Server = sumber kebenaran untuk data yang sudah diakui; klien **tidak boleh** membuang data yang belum tersinkron.
4. Identitas transaksi tunggal: `clientRef` (klien) ⇄ `transactionId` (server), dijaga konsisten di semua jalur.

---

## 2. Struktur Berkas & Tanggung Jawab

```
index.html               Shell + seluruh markup view (Ringkasan, Pemasukan, Pengeluaran,
                         Tabungan, Laporan, Pengaturan) + nav mobile & sidebar
css/style.css            Seluruh gaya (token warna, komponen, media query mobile/desktop)
js/app.js     (~2581 l)  Controller UI: router view, render, handler, processSyncQueue, modal
js/store.js   (~1004 l)  Penyimpanan lokal, antrean sinkronisasi, merge server⇄lokal, tombstone,
                         exportJSON/validateBackup/restoreBackup
js/charts.js  (~220 l)   Kanvas: renderCashFlowChart(canvasId, data, options), renderDonutChart
js/api.js     (~233 l)   Klien fetch ke GAS (satu-satunya network call)
js/auth.js    (~682 l)   Sesi Google + fallback login
js/config.js             Endpoint & konstanta
js/format.js             Helper murni (rupiah, tanggal, escapeHtml)
sw.js                    Service worker (network-first HTML, cache aset per-URL)
manifest.json            Manifest PWA (standalone, 4 ikon, 3 shortcut)
server.js                Server statis lokal (port 3000) untuk pengujian
mobile-webpack.mjs       Mengemas berkas web → www/ (webDir Capacitor)
capacitor.config.json    Konfigurasi pembungkus Android/iOS
package.json             Skrip npm: web:pack, cap:*, android:apk, ios:open
.github/workflows/       android-apk.yml (build APK di cloud) + validate.yml
MOBILE_BUILD.md          Panduan 4 cara memasang di HP (APK dari Actions / PWA / lokal / iOS)
backend/apps-script/     Backend GAS (Transactions.gs, Api.gs, Schema.gs, Auth.gs, …)
test/                    Uji proyek: core, client-ref, e2e-smoke, e2e-edit
```

**Kunci localStorage yang dipakai** (jangan diubah tanpa migrasi):
`finflow_transactions_v1`, `finflow_investments_v1`, `finflow_settings_v1`,
`cashflow_sync_queue_v1` (**antrean sinkronisasi**), `cf.syncRetired.v1` (item tertunda),
`cf.voided.v1` (**tombstone / bukti hapus**), `cf.dateRange.v1` (Rentang Data).

---

## 3. Alur Data (ringkas)

```
Input user → store.saveTransactions()  (normalisasi baris + verifikasi baca-balik)
           → store.enqueueSync('transaction','create', row)   [clientRef stabil]
           → app.processSyncQueue(): api.post('createTransaction', {clientRef, …})
                 ├─ sukses  → item antrean dibuang (diakui server)
                 ├─ sementara (jaringan/timeout) → item DIPERTAHANKAN, loop berhenti (aman offline)
                 └─ permanen & BUKAN create → item dipensiunkan ke cf.syncRetired.v1 (antrean tidak macet)
Tarikan server → store.syncFromApi(): api.get('listTransactions', {includeVoided:true})
                 → baris status 'voided' dicatat sebagai TOMBSTONE (cf.voided.v1) lalu disaring
                 → merge server⇄lokal:
                      • buang baris lokal HANYA bila ada bukti hapus (tombstone) atau sudah ada di server
                      • baris lokal yang belum tersinkron SELALU dipertahankan (anti kehilangan data)
Hapus → hapus lokal + recordVoided_() + enqueueSync('transaction','void',{id,version})
     → server menandai status 'voided' → perangkat lain menerima bukti hapus → tidak muncul kembali
```

---

## 4. Alur Pengerjaan (kronologi batch & commit)

| Batch | Fokus | Commit kunci |
|---|---|---|
| 6–10 | Rename menu, Rentang Data, revisi Ringkasan/Tabungan/Pemasukan/Pengaturan, grafik histori | `7128410` … |
| 11 | Pulihkan tata letak desktop, kartu net worth di Ringkasan mobile | `422bc49`, `3070a6a`, `b29cace` |
| 12 | Indikator "Data Lokal Belum Tersinkron" (berbasis antrean nyata) | `491ecd4` |
| 13 | Antrean tidak macet karena 1 item permanen + UI indikator desktop | `12afee8`, `780f287` |
| 14 | Tombol Muat Ulang menjalankan antrean; konflik versi tidak memblokir | `5464b97` |
| 15 | Struktur eksplisit bagian sync desktop (dot + tombol sebaris) | `7d85fc7`, `32da7ad`, `ba8c0d9` |
| 16 | **P0 integritas data**: transaksi lokal tidak hilang saat pull, penyimpanan terverifikasi, default tanggal lokal, anggaran Rp 0, sudut modal | `f1e5a99`, `731b898`, `0d26302` |
| 16b | Perbaikan kritis grafik Cash Flow (batang seragam, pemasukan tidak tampil) | `09a8d78` |
| 17 | **P0 duplikasi**: identitas transaksi tunggal (clientRef stabil + pemetaan + merge), create tidak dipensiunkan, guard klik cepat | `3a6920d`, `9d32259` |
| 17b | Duplikasi **tanpa bergantung clientRef server** (fallback tanda tangan) + grafik tetap tampil di luar rentang | `8f83590` |
| 18 | Rincian per kategori di bawah grafik (Pemasukan & Pengeluaran) | `65346c7` |
| 19 | Pengeluaran & Pemasukan memakai pola **tabel** Tabungan + Aksi Edit/Hapus per baris | `53b8039`, `24fd7a3` |
| 20 | Paritas **mobile**: tombol utuh di HP, label "Histori Pemasukan", angka dasbor & batas belanja akurat | `bde22fd` |
| 21 | Halaman Pengeluaran: hapus filter Hari Ini/Kemarin/7 Hari/Bulan/Semua + filter kategori (ikut Rentang Data dasbor) | `8a1604a` |
| 22 | Revisi 5 item (Home tanpa aksi, judul Expense, Sources List, teks rentang, tombol tabungan, grafik batang Laporan) | `6b2ca20` |
| 23 | Pengeluaran disamakan dengan Pemasukan; tombol Tabungan sejajar horizontal | `2180c81` |
| 24 | Grafik Pemasukan memakai data pemasukan (bug: sebelumnya diberi data tabungan); judul "Rincian Sumber Pengeluaran"; kategori `investment-general` dihapus; grafik tabungan hijau tua | `b34c3b9`, `8a034f6` |
| 25 | Ikon navigasi: Pemasukan (uang masuk, panah bawah) & Tabungan (celengan ayam) | `da66615` |
| 26 | Grafik Tabungan: tinggi batang **proporsional** nominal (sebelumnya memakai total berjalan) | `2d6d399` |
| 27 | Laporan: Ringkasan Keuangan berbasis rentang + grafik 3 komponen + indikator terukur | `a20be0b` |
| 28 | Laporan: **Donut Chart 4 komponen** (Pemasukan/Pengeluaran/Tabungan/Uang Tersimpan) | `584c1c8` |
| 29 | Laporan: kartu Ringkasan dipisah dari kartu Indikator; teks tengah donut | `b030402` |
| 30 | Beranda: kartu Total Net Worth kuning emas; teks tanpa tanda seru | `946aeeb` |
| 31 | Beranda: label & nominal bold putih; teks "Jangan Besar Pasak Daripada Tiang" | `e08ba3c` |
| 32 | **Audit integritas menyeluruh**: tombstone (bukti hapus) lintas perangkat, backup lama dinormalisasi | `0d9c10c` |
| 33 | Aset mobile: ikon PWA asli, manifest lengkap, wrapper Capacitor, panduan build | `fd3a2f7` |
| 34 | **CI: build APK otomatis di cloud** (+ perbaikan agar berhasil) | `ed10ca7`, `d7856fe` |

---

## 5. Skill & Tool yang Dipakai (agar bisa diulang)

### 5.1 Tool AI/harness
- **Baca/tulis berkas**: `read`, `write`, `edit` (edit dengan `old_string` unik).
- **Cari**: `glob` (pola berkas), `grep` (isi berkas) — bukan `find`/`rg` lewat shell.
- **Shell**: PowerShell (`pwsh`) untuk menjalankan Node/Python/git dan verifier.
- **Python 3 + Pillow** (runtime DSH) untuk **membuat ikon PNG secara programatik** dan
  analisis piksel (memastikan ikon tidak kosong).
- **Node.js 22** untuk semua verifier browser & skrip patch.
- **Chrome headless + CDP** (WebSocket ke `--remote-debugging-port`) untuk uji UI nyata.
- **git** (commit/push/log/show/cat-file) dan **GitHub API** (Actions: status run, artifacts).
- **GitHub Actions** untuk build APK Android di cloud (tanpa Android Studio lokal).

### 5.2 Teknik yang terbukti penting (hafalkan!)
1. **Patch dengan pengaman sintaks**: setiap perubahan diikuti `node --check`; bila gagal →
   otomatis kembalikan berkas. Ini menyelamatkan `app.js` beberapa kali.
2. **Line-ending**: blob repo memakai **LF** untuk `js/*.js` dan **CRLF** pada sebagian berkas HTML/CSS.
   Salah menuliskan line-ending membuat diff tampak mengubah **seluruh berkas** (4.700 baris).
   → Deteksi dari `git cat-file blob HEAD:<file>` lalu tulis dengan gaya yang sama.
3. **Jangan pakai `>` PowerShell** untuk menulis berkas (`Out-File` menghasilkan UTF-16 dan
   BOM ganda). Gunakan `.NET [IO.File]::WriteAllText` dengan `UTF8Encoding($false)` atau tool `write`.
4. **Kutip bersarang di PowerShell mudah gagal.** Untuk manipulasi teks ber-kutip, tulis
   **skrip Node** lalu jalankan (`node skrip.mjs`) — jauh lebih andal.
5. **Commit dengan `-F berkas-pesan`**: pesan berisi tanda kutip/`-` akan dianggap *pathspec* bila
   memakai `-m` dan menyebabkan commit gagal (pernah terjadi).
6. **Verifier per fitur** (lihat §6). Setiap perbaikan **wajib** punya verifier yang mengukur
   hasil nyata (bukan sekadar "kode terpasang").
7. **Mock GAS di dalam halaman**: pasang `window.CashflowApi` tiruan yang meniru kontrak backend
   (termasuk `includeVoided`, dedup `clientRef`, status `voided`) untuk uji tanpa menyentuh data asli.
8. **Uji lintas perangkat**: jalankan **dua sesi browser terpisah** dengan **state server tiruan
   yang sama** (state dioper sebagai JSON) + localStorage berbeda → mensimulasikan dua HP.
9. **Ukur piksel kanvas** untuk membuktikan grafik benar (tinggi batang, warna donut) —
   `getImageData` lalu hitung piksel per warna/kolom.
10. **Normalisasi & fallback rentang**: bila Rentang Data aktif tidak memuat data, tampilkan
    seluruh data + penanda (jangan biarkan grafik/daftar kosong).
11. **Verifier di workspace, bukan di repo**: skrip uji disimpan di
    `C:\Users\Batara\Documents\deepseek-harness\default-workspace\tools\cashflow-*.mjs`
    (repo produksi tetap bersih). Hanya aset aplikasi yang masuk repo.

### 5.4 Jebakan yang PERNAH terjadi (jangan diulang)

| Jebakan | Akibat | Pencegahan |
|---|---|---|
| Menambahkan `"type": "module"` ke `package.json` | **`server.js` (CommonJS) gagal start** → semua suite browser gagal (`ERR_CONNECTION_REFUSED`) | Jangan pernah menambahkan `type: module`. Skrip bantu pakai ekstensi `.mjs` |
| Menulis berkas dengan `>` di PowerShell | Berkas jadi **UTF-16** (rusak untuk web) | Pakai `.NET [IO.File]::WriteAllText` + `UTF8Encoding($false)`, atau tool `write` |
| Salah line-ending (LF ⇄ CRLF) | Diff tampak mengubah **seluruh berkas** (ribuan baris) | Samakan dengan `git cat-file blob HEAD:<berkas>` |
| `git commit -m` berisi tanda kutip/`-` | Dianggap *pathspec* → commit gagal | Pakai `-F <berkas pesan>` |
| Mengutip bersarang di PowerShell | Skrip gagal parse (tidak ada yang jalan) | Tulis skrip **Node/Python** lalu jalankan |
| Membuang baris lokal "karena tidak ada di server" | **Kehilangan data pengguna** | Hanya buang bila ada **tombstone** (bukti hapus) |
| Mengandalkan `clientRef` dari server | Backend lama tidak mengembalikannya → baris ganda | Sediakan **fallback tanda tangan** (judul+nominal+tanggal) |
| Menjadikan `not found` sebagai error permanen untuk create | Transaksi pengguna dibuang tanpa terkirim | **Create tidak pernah dipensiunkan** |
| Memakai `||` di PowerShell 5.1 | Perintah gagal parse | Pakai `-or` / pernyataan terpisah |
| Mengedit teks ber-kutip lewat `node -e` | Kutip hilang → skrip rusak | Tulis berkas skrip, jangan `-e` |

> **Catatan berkas lama di repo:** `AGENTS.md` dan `PROJECT_CONTEXT_AI.md` sebagian menjelaskan
> **proyek lain/legacy** (UangHarian: `gas/Code.gs`, `/mock-gas`, port 4173). Untuk CashFlow,
> rujukan yang benar adalah **dokumen ini**. Selain itu `js/config.js` dan `js/format.js`
> **sudah tidak dimuat** oleh `index.html` (fungsinya menyatu di `js/api.js`/`js/app.js`) —
> jangan bingung bila menemukannya.

### 5.5 Lingkungan (fakta yang perlu diketahui AI berikutnya)

- Python: `C:\Users\Batara\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe` (punya Pillow).
- Node: `C:\Users\Batara\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe` (v22).
- **Tidak ada** JDK, Android SDK, Gradle, adb di mesin ini → APK **tidak bisa** dibangun lokal;
  solusinya build di **GitHub Actions** (Cara 0 pada `MOBILE_BUILD.md`).
- Server statis lokal: `node server.js` → `http://127.0.0.1:3000` (dipakai verifier).

---

## 6. Daftar Suite Uji & Cara Menjalankannya

> **Suite uji kini ADA DI DALAM REPO** (`tests/browser/`, 38 berkas) sehingga AI mana pun yang
> meng-clone repo dapat menjalankannya tanpa salinan tambahan. Runner: `npm run test:browser`.
> (Salinan kerja saya ada juga di `…\default-workspace\tools\cashflow-*.mjs` — isinya sama.)

Cara tercepat (menyalakan server statis & menjalankan semuanya):

```powershell
cd D:\2026\24_CLOUDE\7_Cashflow-app
npm run test:browser            # semua suite + ringkasan lulus/gagal
node tests/run-all.mjs dup      # hanya suite yang namanya memuat "dup"
```

Bila Chrome tidak di lokasi standar: set `CHROME_PATH` (Windows/macOS/Linux).

> **Hasil runner terakhir:** `npm run test:browser` → **27/38 lulus**. Dari 11 yang gagal,
> **semuanya suite HISTORIS** (ditulis untuk UI versi lama) — **tidak ada** suite inti yang gagal.
> Daftar & alasannya ada di `tests/HISTORIS.md`. Untuk gerbang cepat pakai `npm run test:core`.
> Aturan: jangan mengubah aplikasi demi membuat suite historis hijau — perbarui ekspektasi ujinya.

Cara manual (satu suite, server harus jalan):

```powershell
node server.js                  # di satu terminal (http://127.0.0.1:3000)
node tests/browser/cashflow-audit-final-verify.mjs
```

Uji milik proyek (dari folder repo):

```powershell
cd D:\2026\24_CLOUDE\7_Cashflow-app
node --test test/core.test.mjs
node --test test/client-ref.test.mjs
node test/e2e-smoke.mjs      # 8/8
node test/e2e-edit.mjs       # 9/9
```

**Baseline hasil terakhir (semua hijau):** audit final **11/11** · duplikasi **13/13** ·
integritas P0 **7/7** · mobile-parity **26/26** · mobile-only **27/27** · Laporan donut **17/17** ·
pemisahan kartu **11/11** · grafik tabungan **6/6** · histori+edit **7/7** · Beranda **13/13** &
**9/9** · halaman Pengeluaran **15/15** · revisi-4 **6/6** · revisi-5 **9/9** · unit **fail 0** ·
client-ref **fail 0** · e2e-smoke **8/8** · e2e-edit **9/9**.

> Suite lama yang ekspektasinya **sudah disuperseded** (jangan dianggap bug baru):
> `cashflow-savings-reports-verify.mjs` (masih mengharapkan ikon/nama lama) dan
> `cashflow-mobile-parity-verify.mjs` (masih memakai judul "Rincian Sumber Pemasukan" gaya lama).
> Bila ada perubahan permintaan, perbarui **ekspektasi uji** dan catat sebagai supersesi.

---

## 7. Aturan Wajib (guardrails) — jangan dilanggar

1. **Jangan menyentuh data produksi** (Spreadsheet pengguna): tanpa hapus, tanpa reset, tanpa
   dedup massal, tanpa menimpa backup. Semua uji memakai **data contoh di browser/mock**.
2. **Jangan deduplikasi otomatis** data lama. Bila perlu, hanya **daftar kandidat non-destruktif**
   untuk ditinjau pengguna.
3. **Backend hanya diubah bila pemilik mengizinkan** — dan ketahui bahwa push ke `main` yang
   menyentuh `backend/apps-script/**` **otomatis men-deploy backend ke Apps Script** lewat
   workflow `Deploy Apps Script backend` (lihat §27 butir 1). Uji dulu; jangan pernah push
   berkas `.gs` setengah jadi.
4. **Satu submit = satu transaksi.** Jangan pernah membuat jalur tulis kedua tanpa `clientRef`.
5. **Jangan buang baris lokal tanpa bukti hapus (tombstone)** — risiko kehilangan data lebih berat
   daripada risiko muncul kembali. (Pelajaran dari percobaan yang dibatalkan pada Batch 32.)
6. **Token aset wajib dinaikkan** (`?v=YYYYMMDDx`) setiap rilis agar perangkat memuat kode baru.
7. **Urutan rilis**: uji → token → `git add` → commit (`-F` berkas pesan) → `git push origin main`
   → tunggu ±100 detik → **verifikasi live** (token & penanda kode ada di URL Pages).
8. **Jangan mengklaim PASS tanpa bukti.** Verifier harus mengukur perilaku nyata; bila ekspektasi
   uji usang, perbarui eksplisit sebagai supersesi.
9. **Rollback**: `git revert <commit> && git push` (tidak menyentuh data pengguna).
10. Jangan mengubah `css/style.css` untuk desktop saat instruksi hanya untuk mobile →
    bungkus aturan dalam `@media (max-width: 767px)`.

---

## 8. Prosedur Rilis (langkah pasti)

```powershell
# 1) jalankan gerbang uji (semua suite di §6) — semua harus 0 FAIL
# 2) naikkan token cache
#    index.html : ?v=<lama>  ->  ?v=<baru>
# 3) commit & push
$t='D:\2026\24_CLOUDE\7_Cashflow-app'
$enc=New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText("$env:TEMP\msg.txt","pesan commit`n",$enc)
git -C $t add <berkas>
git -C $t -c core.autocrlf=false commit -q -F "$env:TEMP\msg.txt"
git -C $t push origin main
# 4) verifikasi produksi (wajib)
(Invoke-WebRequest 'https://bss-batara.github.io/cashflow-app/' -UseBasicParsing).Content -match '<token baru>'
# 5) cek Actions
Invoke-WebRequest 'https://api.github.com/repos/Bss-Batara/cashflow-app/actions/runs?per_page=6' -UseBasicParsing
```

---

## 9. Keputusan Desain Penting (log keputusan)

| Keputusan | Alasan |
|---|---|
| `clientRef` stabil (dibuat sekali, dipakai ulang di retry) | Backend dedup berdasarkan `client_ref`; tanpa ini retry membuat baris baru |
| Operasi **create tidak pernah dipensiunkan** | Pernah menyebabkan transaksi pengguna hilang tanpa terkirim |
| `not found` **bukan** error permanen untuk create | Kategori belum teresolusi → harus dicoba ulang, bukan dibuang |
| Guard `txSubmitting` + time-box 8 detik | Mencegah klik cepat menghasilkan beberapa baris |
| Merge mempertahankan baris lokal kecuali ada bukti hapus | Anti kehilangan data; tombstone menyelesaikan kemunculan kembali |
| Tombstone dari server (`includeVoided`) | Satu-satunya cara aman mengetahui penghapusan lintas perangkat |
| Fallback tanda tangan (judul+nominal+tanggal) | Produksi bisa berjalan di backend yang belum mengembalikan `clientRef` |
| Grafik/daftar memakai `filterRentangEfektif_` | Data di luar Rentang Data tetap terlihat (tidak "kosong" palsu) |
| Uji disimpan di **workspace**, bukan repo | Repo produksi tetap bersih & ringan |
| APK dibangun di GitHub Actions | Mesin pengembang tidak punya JDK/Android SDK |

---

## 10. Status Terkini & Langkah Melanjutkan

**Sudah selesai & terverifikasi:** seluruh revisi UI/UX (Batch 6–33), integritas data
(anti-duplikasi, anti-hilang, anti-muncul-kembali), sinkronisasi offline & lintas perangkat,
grafik Pemasukan/Pengeluaran/Tabungan/Laporan, paritas mobile, ikon & manifest PWA,
**APK Android otomatis di cloud**, serta dokumen ini.

**Belum selesai / risiko yang tersisa**
1. **IPA iOS** belum ada: butuh macOS + Xcode + akun Apple Developer (prosedur ada di `MOBILE_BUILD.md`).
2. **APK yang dihasilkan masih debug build** (belum ditandatangani keystore untuk Play Store).
3. **Uji di perangkat fisik** (Android/iPhone asli, dua akun) belum dilakukan.
4. **Data duplikat lama** dari insiden sebelum Batch 17 **belum** dibersihkan (menunggu keputusan pemilik;
   hanya boleh dibuatkan daftar kandidat).
5. **Perubahan backend Apps Script** (bila diperlukan) harus di-deploy pemilik dari editor GAS.
6. Beberapa suite uji lama ekspektasinya sudah usang (lihat catatan di §6).

**Rekomendasi langkah berikutnya**
1. Pasang APK dari Actions di HP Android → catat temuan → perbaiki → rilis (prosedur §8).
2. Jalankan semua suite (§6) sebagai baseline sebelum menyentuh kode.
3. Bila ingin fitur baru: tambahkan **verifier** lebih dulu, baru implementasi.
4. Bila ingin merapikan data lama: buat **laporan kandidat duplikat non-destruktif**, minta persetujuan pemilik.

---

## 11. Checklist untuk AI Berikutnya (sebelum mengubah kode)

- [ ] Sudah membaca dokumen ini sampai §10.
- [ ] Sudah menjalankan suite uji (§6) dan mencatat baseline.
- [ ] Perubahan **terbatas pada scope** yang diminta (halaman/fitur yang disebut).
- [ ] Setiap perubahan diikuti `node --check` (JS) atau validasi JSON.
- [ ] Verifier baru/(diperbarui) mengukur perilaku nyata; ekspektasi usang ditandai sebagai supersesi.
- [ ] Tidak menyentuh data produksi & tidak melakukan dedup destruktif.
- [ ] Token aset dinaikkan; commit memakai `-F`; push ke `main`; verifikasi live.
- [ ] Melaporkan hasil apa adanya (termasuk yang gagal/belum terverifikasi).

---

## 12. Checkpoint: Staging Provisioner Security Hardening (2026-12-01)

Bagian ini mencatat pekerjaan terbaru untuk menyiapkan provisioning staging yang
terisolasi. Jangan menjalankan provisioning/OAuth sebelum gate lokal dan langkah
manual di bawah selesai.

### Scope perubahan

- `tools/staging-provisioner.mjs`
  - Menambahkan comparator opsional untuk production Spreadsheet, Script, dan Deployment ID.
  - Menambahkan metadata lookup melalui Google APIs untuk Spreadsheet dan Apps Script project.
  - Memverifikasi metadata Spreadsheet, Script, dan Deployment sebelum `updateContent()`.
  - Memverifikasi deployment baru sebelum menyimpan state.
  - State/output tetap dibatasi ke `.staging/`.
- `tools/staging-provisioner-lib.mjs`
  - Menambahkan guard metadata:
    `assertStagingSpreadsheetMetadata`, `assertStagingScriptMetadata`, dan
    `assertStagingDeploymentMetadata`.
  - `managedBy` tetap hanya syarat state, bukan bukti identitas resource tunggal.
  - `buildProvisionPlan()` menolak state yang sama dengan comparator production ID.
- `test/staging-provisioner.test.mjs`
  - Menambahkan deterministic tests untuk tampered state, production IDs, metadata
    mismatch, verification failure, dan metadata staging yang valid.
- `docs/STAGING_VALIDATION.md`
  - Mendokumentasikan comparator Script/Deployment ID dan command provisioning staging.

### Status validasi

- Sebelum patch identity guard: 8/8 Node tests PASS.
- Setelah patch: 11/11 Node tests PASS berdasarkan verifikasi lokal terakhir.
- Static diagnostics untuk tiga file JavaScript: tidak ada error.
- Tidak ada OAuth, Google API request, resource creation, deployment, atau akses production.
- Dry-run tidak melakukan provisioning; `--bootstrap-auth --dry-run` tetap dapat
  memicu OAuth lokal, sehingga jangan gunakan flag tersebut untuk gate tanpa otorisasi.

### Safety behavior

1. Production endpoint hanya comparator HTTPS; tidak pernah menjadi target `fetch()`.
2. Production Spreadsheet ID wajib berbeda bila diberikan.
3. Production Script/Deployment ID wajib berbeda bila comparator diberikan.
4. Resource reuse mengambil metadata aktual dan gagal tertutup bila ID/title tidak cocok.
5. Guard Script berjalan sebelum upload/update backend content.
6. Deployment diverifikasi melalui Script ID yang dipakai pada request metadata.
7. Token hanya dikirim sebagai Authorization header dan tidak disimpan di state,
   output, URL, atau log.

### Konfigurasi comparator wajib untuk gate berikutnya

Gunakan hanya dummy staging account dan nilai production comparator yang sudah
diketahui pemilik; jangan menulis token atau kredensial ke file:

```powershell
$env:CASHFLOW_STAGING_ADMIN_EMAIL = '<dummy-staging-admin-email>'
$env:CASHFLOW_PRODUCTION_SPREADSHEET_ID = '<production-spreadsheet-id>'
$env:CASHFLOW_PRODUCTION_SCRIPT_ID = '<production-script-id>'
$env:CASHFLOW_PRODUCTION_DEPLOYMENT_ID = '<production-deployment-id>'
```

Gate lokal yang aman:

```powershell
node tools/staging-provisioner.mjs `
  --dry-run `
  --name CashFlow-Staging `
  --production-endpoint '<actual-production-exec-url>' `
  --production-spreadsheet-id '<production-spreadsheet-id>' `
  --production-script-id '<production-script-id>' `
  --production-deployment-id '<production-deployment-id>'
```

Command tersebut tidak melakukan OAuth, network request, pembuatan resource, atau
deployment. Setelah gate lokal lulus, provisioning staging masih memerlukan OAuth
manual dan harus dijalankan hanya terhadap akun/project/Spreadsheet staging.

### Residual risks

- Test suite provisioner masih dominan menguji helper/guard secara deterministic;
  orchestration penuh dengan mock `GoogleApi` belum menjadi test terpisah.
- Metadata title dan comparator ID harus diverifikasi ulang pada staging nyata;
  real Google staging belum pernah dibuat atau diuji.
- Production tetap tidak boleh diubah oleh agent. Deployment Apps Script staging
  harus dibuat manual oleh pemilik setelah authorization.

## 13. Checkpoint: Staging Provisioner Dry-Run Validation (2026-12-02)

Checkpoint ini menyimpan hasil validasi aktual setelah pemulihan runtime Node.js dan terminal.

### Patch yang divalidasi

- `tools/staging-provisioner.mjs` - dry-run tidak lagi mewajibkan `CASHFLOW_STAGING_ADMIN_EMAIL`; guard admin tetap aktif untuk provisioning normal.
- `test/staging-provisioner.test.mjs` - menambahkan regression test dry-run tanpa kredensial staging dan tanpa akses Google API.

### Hasil test aktual

- Command: `node --test test/staging-provisioner.test.mjs`
- Total: **12**
- Lulus: **12**
- Gagal: **0**
- Dibatalkan: **0**
- Skipped: **0**
- Durasi: **473 ms**
- Dry-run tanpa admin staging dan OAuth: **PASS**
- Runtime: Node.js test runner berhasil dieksekusi.

### Batas validasi dan status rilis

- Dry-run tidak membuat, mengubah, atau menghapus resource dan tidak memanggil Google API.
- Provisioning normal tetap memerlukan konfigurasi admin staging serta autentikasi.
- Risiko yang belum diverifikasi: orchestration penuh dengan mock Google API dan provisioning staging nyata; keduanya tetap memerlukan validasi terpisah tanpa menyentuh production.
- File implementation/test di atas dan dokumen ini **belum committed dan belum deployed**.

## 14. Checkpoint: Core + Provisioner Validation Review (2026-12-02)

### Automated test results

- `node --test .\\test\\staging-provisioner.test.mjs`: **12 PASS, 0 FAIL**.
- `node --test .\\test\\core.test.mjs`: **18 PASS, 0 FAIL**.
- Combined result: **30 PASS, 0 FAIL**.

### Review status

- The staging provisioner dry-run checkpoint remains valid.
- Code review scope includes the pending modified/untracked workspace files, especially `js/store.js`, `js/api.js`, `js/app.js`, backend Apps Script files, `tools/`, `test/`, and `js/config.js`.
- Git inventory, diff whitespace validation, and untracked-file review require a working terminal; they are not represented as completed until actual Git output is captured.
- No production API, OAuth, provisioning, deployment, commit, or push was performed.

### Integration status and residual risks

- The 30 tests are automated local tests only.
- Physical-device testing, live staging provisioning, Apps Script deployment verification, and production integration testing remain unperformed.
- Any unrelated or security-sensitive changes among the 13 uncommitted workspace changes remain pending explicit Git inspection.

## 15. Checkpoint: Bootstrap-Auth Dry-Run Safety Review (2026-12-02)

- Static review found that `--bootstrap-auth --dry-run` previously called `accessToken()`, which could invoke `gcloud auth application-default login` and request OAuth.
- The dry-run branch now returns its local plan before token acquisition; `--bootstrap-auth` is ignored during dry-run.
- Normal provisioning still calls `accessToken()` and retains its existing authentication behavior.
- Added regression test: `dry-run ignores bootstrap-auth without requesting OAuth`.
- Updated `docs/STAGING_VALIDATION.md` so dry-run is documented without `--bootstrap-auth`; the normal provisioning command retains `--bootstrap-auth`.
- The new regression test has not been executed in this session; the prior 12/12 result remains historical until the suite is rerun.

## 16. Checkpoint: Final Dry-Run Regression Results (2026-12-02)

### Actual user-executed test results

- `staging-provisioner.test.mjs`: **13 PASS, 0 FAIL**.
- `core.test.mjs`: **18 PASS, 0 FAIL**.
- Combined result: **31 PASS, 0 FAIL**.
- Regression test `dry-run ignores bootstrap-auth without requesting OAuth`: **PASS**.

### Behavior distinction

- Dry-run performs only local validation and does not request tokens, start OAuth, contact Google, or provision resources.
- Normal provisioning retains the existing authentication flow and may use `--bootstrap-auth`.
- `docs/STAGING_VALIDATION.md` no longer instructs users to run `--bootstrap-auth --dry-run`.

### Validation status

- This checkpoint records the user-executed tests; no additional test execution was performed by this session.
- Git status, diff statistics, whitespace checks, and untracked-file inventory remain pending until actual terminal output is available.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 26. Checkpoint: Untracked File Review (2026-12-02)

### Files reviewed

- `docs/STAGING_VALIDATION.md`
- `js/config.js`
- `test/staging-provisioner.test.mjs`
- `tools/staging-provisioner.mjs`
- `tools/staging-provisioner-lib.mjs`

### Findings

- No credentials, OAuth tokens, or passwords were found in the reviewed untracked files.
- `js/config.js` contains the existing production API endpoint as application configuration; it does not contain an access token.
- The staging provisioner dry-run returns before token acquisition, OAuth, Google API calls, or resource mutation.
- Normal provisioning retains the staging-admin and authentication gates, resource identity checks, `.staging/` state restriction, and token redaction from state/output/URL/logs.
- The staging documentation distinguishes local dry-run from normal provisioning and requires isolated staging resources and dummy accounts for live validation.
- The deterministic staging tests cover endpoint separation, resource identity, unsafe state, OAuth-free dry-run, and the combined `--bootstrap-auth --dry-run` regression.

### Remaining review limitation

- The complete tracked-file `git diff` still requires terminal output for line-by-line comparison against `HEAD`; the Codex process runner cannot execute Git commands in this session. The user-provided `git status`, `git diff --stat`, and `git diff --check` outputs remain the authoritative Git evidence currently available.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 25. Checkpoint: Local E2E Verification (2026-12-02)

### Actual user-executed results

- `node test/e2e-smoke.mjs`: **8/8 PASS**.
- `node test/e2e-edit.mjs`: **9/9 PASS**.
- E2E coverage verified application loading, dashboard metrics, sync success/failure visibility, queue retention and retry recovery, rendering, edit behavior, stable transaction IDs, offline edit queueing, online retry, and absence of exceptions.

### Terminal note

- The line `[CashFlow] Rollback restore backup gagal: Error: quota` was pasted into PowerShell as a command and produced a PowerShell parser error. It is a test log line from the simulated storage-failure scenario, not an application execution failure.
- No application files were changed by that parser error.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 24. Checkpoint: Manual UI Verification After App Guard Fixes (2026-12-02)

### Actual user-executed browser verification

- Local application opened successfully.
- Daily budget value `0` saved successfully.
- Monthly budget value `0` saved successfully.
- Empty/invalid transaction submission displayed validation as expected.
- A valid transaction could be submitted after the rejected submission.
- Rapid-submit guard did not create duplicate transactions.
- Browser console showed no errors during these checks.

### Status

- The two targeted `js/app.js` fixes are manually verified as **PASS** in the local browser.
- Automated regression baseline remains **33 PASS, 0 FAIL**: core **20/20** and staging provisioner **13/13**.
- Live staging integration, production release, and external resource validation remain pending.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 23. Checkpoint: Latest Local Regression Run (2026-12-02)

### Actual user-executed results

- `node --test .\\test\\core.test.mjs`: **20 PASS, 0 FAIL**, duration `141.0111 ms`.
- `node --test .\\test\\staging-provisioner.test.mjs`: **13 PASS, 0 FAIL**, duration `80.6662 ms`.
- Combined result: **33 PASS, 0 FAIL**.
- The expected simulated `quota` warning appeared during the restore failure regression; the test passed.

### Git inventory

- Modified tracked files: `.gitignore`, `AI_HANDOFF_PROJECT.md`, `backend/apps-script/Api.gs`, `backend/apps-script/Config.gs`, `index.html`, `js/api.js`, `js/app.js`, `js/store.js`, and `test/core.test.mjs`.
- Untracked entries: `docs/STAGING_VALIDATION.md`, `js/config.js`, `test/staging-provisioner.test.mjs`, and `tools/`.
- `git diff --stat`: 9 tracked files, 543 insertions, 20 deletions. Untracked content is not included in this statistic.
- `git diff --check`: no whitespace errors. Git emitted LF-to-CRLF normalization warnings for existing modified files.
- The full diff and every untracked file still require explicit review before release.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 22. Checkpoint: UI Validation Guard Fixes (2026-12-02)

### Targeted changes

- `js/app.js` now preserves a valid zero daily or monthly budget instead of replacing it with a non-zero fallback.
- `js/app.js` now releases the transaction-submit guard when client-side validation rejects an empty title or non-positive amount, preventing a temporary submit lock.
- No backend, API contract, staging tool, test, dependency, or deployment configuration was changed for these fixes.

### Validation status

- Editor diagnostics report no errors in `js/app.js`.
- The latest user-executed runtime baseline before these UI-only changes remains **33 PASS, 0 FAIL**: core **20/20** and staging provisioner **13/13**.
- The two UI paths above still require browser/manual verification or a dedicated UI test; they are not claimed as runtime-tested in this checkpoint.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 21. Checkpoint: Dry-Run Invalid Configuration Guard (2026-12-02)

- A user-executed dry-run using placeholder values stopped safely with
  `Provisioning stopped safely: Invalid URL`.
- This confirms invalid endpoint configuration fails before token acquisition or
  Google API access. It is not a staging integration result.
- A second dry-run with a syntactically valid HTTPS endpoint and literal
  `REAL_*` comparator placeholders returned the local staging plan successfully
  after the invalid configuration was corrected. Admin credentials and OAuth
  were absent, and no Google API/resource operation was performed.
- Real staging validation remains blocked until an actual HTTPS production
  comparison endpoint and isolated staging resources/credentials are supplied.

## 20. Checkpoint: Restore Settings Verification (2026-12-02)

### Targeted fix

- `js/store.js` now verifies settings persistence as part of backup restore,
  alongside transactions and investments. A silent/no-op settings write now
  fails the restore and triggers rollback before queue mutation.
- `test/core.test.mjs` adds deterministic coverage for silent settings storage
  failure and verifies the complete transaction, investment, settings, and
  sync-queue snapshot remains unchanged.

### Validation status

- Editor diagnostics report no errors in the changed files.
- Actual user-executed runtime validation now passes: core **20/20 PASS** in
  `269.3221 ms`, and staging provisioner **13/13 PASS** in `154.1045 ms`.
- Combined result: **33 PASS, 0 FAIL**. The simulated `quota` warning is expected
  from the storage-failure regression and does not represent a failed test.
- `git diff --check` produced no whitespace errors; Git still reports
  LF-to-CRLF normalization warnings for several modified files.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 19. Checkpoint: Staging Endpoint URL Hardening (2026-12-02)

### Targeted security fix

- `tools/staging-provisioner-lib.mjs` now rejects staging and production
  comparison endpoints containing URL credentials, query parameters, or
  fragments. The frontend launch URL builder applies the same guard.
- `test/staging-provisioner.test.mjs` adds deterministic coverage for embedded
  credentials and query-token endpoints.
- This prevents credentials or token-like URL data from being propagated into
  the generated staging frontend launch URL.

### Validation status

- Editor diagnostics report no errors in the changed tool and test files.
- Actual user-executed runtime validation now passes: staging provisioner
  **13/13 PASS** in `259.4795 ms`, and core **19/19 PASS** in `197.9362 ms`.
- Combined result: **32 PASS, 0 FAIL**. The endpoint-hardening assertions are
  included in the 13 staging tests.
- The core output includes the expected simulated `quota` warning from the
  storage-failure regression; the regression itself passes.
- `git diff --check` produced no whitespace errors. Git still reports LF-to-CRLF
  normalization warnings for several modified files.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 18. Checkpoint: Restore Regression Runtime Validation (2026-12-02)

### Actual user-executed results

- Runtime: Node.js `v22.14.0`; Git `2.50.1.windows.1`; PowerShell `5.1`.
- `node --test .\\test\\core.test.mjs`: **19 PASS, 0 FAIL**, duration `269.9319 ms`.
- `node --test .\\test\\staging-provisioner.test.mjs`: **13 PASS, 0 FAIL**, duration `102.085 ms`.
- Combined result: **32 PASS, 0 FAIL**.
- The restore partial-storage regression passed and verifies transactions,
  investments, settings, sync queue, and absence of new IDs after failure.
- The `quota` log is emitted by the simulated failed incoming investment write;
  the revised test permits rollback writes and does not indicate a rollback
  failure.

### Git checkpoint

- User-executed `git status --short` identified 9 modified files and 4
  untracked entries, including `docs/STAGING_VALIDATION.md`, `js/config.js`,
  `test/staging-provisioner.test.mjs`, and `tools/`.
- `git diff --check` produced no whitespace errors.
- Git reported LF-to-CRLF normalization warnings for existing modified files;
  this requires review before staging or committing.
- Full diff content and every untracked file have not yet been captured in this
  session because the Codex process runner still fails with
  `helper_unknown_error: setup refresh had errors`.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 17. Checkpoint: Backup Restore Failure Safety (2026-12-02)

### Targeted change

- `js/store.js` now verifies transaction and investment storage after a restore
  write and rolls back the pre-restore transaction, investment, and settings
  snapshots when persistence cannot be verified. Queue entries are created only
  after the verified write succeeds.
- `test/core.test.mjs` adds a deterministic partial-storage-failure regression
  test proving that failed restore does not report success or replace existing
  transactions, investments, settings, or sync queue entries, and leaves no new
  transaction/investment IDs behind.

### Validation status

- Editor diagnostics report no errors in the two changed files.
- The simulated `quota` failure now applies only to the incoming investment
  payload; rollback writes are allowed. Therefore the test does not emit
  `Rollback restore backup gagal` and verifies the complete pre-restore snapshot.
- The VS Code test controller has no registered Node test provider, so the
  alternative test request was not executed.
- The new test and the existing suites were not executed in this session because
  the process runner remains blocked by `helper_unknown_error: setup refresh had errors`.
- The historical baseline remains 31/31 PASS (13 staging-provisioner, 18 core);
  it does not include runtime evidence for the new restore regression test.
- Git status, diff, whitespace checks, and untracked-file inventory remain
  pending until actual terminal output is available.
- No commit, push, deployment, provisioning, OAuth, or production access occurred.

## 27. Checkpoint: GO-LIVE v20261204a + Hardening Identitas Pasca-Create (2026-12-04)

### Temuan P0 sebelum rilis (hampir mematikan produksi)

- `index.html` memuat `js/config.js` lebih dulu dan `js/api.js` melempar error bila
  `window.CashflowConfig` tidak ada, tetapi `js/config.js` **belum dilacak git**.
  Push apa pun yang menyertakan `index.html` baru tanpa berkas itu akan mematikan aplikasi
  produksi total (`js/config.js` 404 → `js/api.js` throw → tidak ada satu pun network call).
  Berkas kini ter-commit. Gerbang baru `tools/cashflow-golive-preflight.mjs` (di workspace)
  mendeteksi tepat kasus "berkas direferensikan `index.html` tetapi tidak dilacak git".

### Rilis 1 — commit `2ff073c` (go-live v20261204a)

- 17 berkas: `js/config.js` (baru), integritas antrean (`js/store.js`, `js/app.js`,
  `js/api.js`), backend Apps Script, alat + dokumen staging, `test/core.test.mjs`.
- Token aset `js/*` → `?v=20261204a`; service worker v3 (`CACHE_NAME cashflow-static-v3`,
  `js/config.js` masuk daftar precache).
- Bukti uji pada commit tersebut: core **20/20** · client-ref **11/11** ·
  staging-provisioner **13/13** · suite browser inti **26/26** · e2e-smoke **8/8** ·
  e2e-edit **9/9** (0 gagal).
- Verifikasi live ke `https://bss-batara.github.io/cashflow-app/` : **11/11 lulus**
  (token baru tersaji 200, penanda kode baru aktif, aksi `health` backend hidup).
- Workflow untuk `2ff073c`: Validate ✅ · pages build and deployment ✅ ·
  Deploy Apps Script backend ✅ · Build Android APK ✅.

### Rilis 2 — hardening identitas pasca-create (v20261204b)

Masalah nyata yang **dibuktikan** verifier baru `tests/browser/cashflow-create-identity-verify.mjs`
(**3/9 lulus SEBELUM patch → 9/9 SESUDAH**):

1. Baris lokal masih memakai id sementara `tx-…` sampai tarikan berikutnya. Bila tarikan
   tepat setelah create gagal (jaringan putus/timeout), hapus & edit pada jendela itu
   dianggap "belum pernah terkirim": hapus hanya berlaku lokal (server tetap `active`
   sehingga baris **muncul kembali** pada tarikan berikutnya) dan edit **hilang diam-diam**.
2. Hapus saat pengiriman create masih berjalan (klik cepat) menyisakan baris `active` di server.

Perbaikan:

- `js/app.js`: balasan `createTransaction`/`createInvestment` ditangkap; identitas server
  langsung dipakai lewat `adoptAcknowledgedCreate_()`; bila baris lokal ternyata sudah
  dihapus pengguna, void otomatis diantrekan supaya server ikut ter-void.
- `js/store.js`: `adoptServerRecord_()` (transaksi & tabungan) + bukti hapus (tombstone)
  kini juga menyaring baris **server** pada merge (transaksi & tabungan).
- Token aset `js/*` → `?v=20261204b`; service worker v4 (`CACHE_NAME cashflow-static-v4`).
- Verifier baru masuk gerbang inti (`tests/run-all.mjs` daftar `CORE`): **27/27 lulus**.

### Fakta operasional baru yang WAJIB diketahui agen berikutnya

1. **Backend Apps Script ter-deploy OTOMATIS**: setiap push ke `main` yang menyentuh
   `backend/apps-script/**` menjalankan workflow `Deploy Apps Script backend`
   (`clasp push --force` + `clasp deploy`) memakai secret repo yang **sudah terpasang**.
   Jadi pernyataan lama "backend hanya di-deploy manual oleh pemilik" TIDAK lagi benar:
   perubahan `.gs` langsung menjadi produksi. Deployment ID tetap sama sehingga URL `/exec`
   tidak berubah, dan klien memakai URL itu dari `js/config.js`.
2. **Bukti rilis live** diambil dengan Chrome headless ke URL Pages memakai
   `tools/cashflow-live-verify.mjs` (workspace): memeriksa token aset, penanda kode baru
   benar-benar aktif, dan aksi `health` backend — publik, tanpa token, tanpa menyentuh
   data keuangan pengguna.
3. **Sandbox DSH**: repo ini di `D:\` sehingga operasi tulis/Chrome/git/`node --check`
   butuh mode `danger-full-access`. `node --test <berkas>` gagal `spawn EPERM` karena
   sandbox menutup pipa stdio; jalankan berkas uji **langsung** (`node test/core.test.mjs`)
   atau lewat runner browser `node tests/run-all.mjs --core`.
4. **Jebakan exit code PowerShell**: `node test/core.test.mjs 2>&1 | ...` menghasilkan
   exit 1 (artefak `NativeCommandError` dari stderr) padahal 20/20 lulus. Redirect stderr
   ke berkas/null agar exit code jujur.
5. **Suite browser memakai port CDP tetap**: satu sesi Chrome harus benar-benar ditutup
   sebelum sesi berikutnya dibuka (atau pakai port berbeda), jika tidak skenario saling
   mengotori lewat halaman/localStorage yang sama.

### Sisa risiko (jujur, belum terverifikasi)

- Uji di perangkat fisik Android/iPhone dengan akun nyata belum dilakukan
  (APK debug sudah tersedia sebagai artifact workflow).
- IPA iOS tetap butuh macOS + Xcode + akun Apple Developer; APK masih debug
  (belum ditandatangani untuk Play Store).
- Data duplikat lama dari insiden sebelum Batch 17 masih menunggu keputusan pemilik
  (hanya boleh dibuatkan daftar kandidat non-destruktif).
- Provisioning staging nyata (OAuth + resource Google terisolasi) belum pernah dijalankan;
  hanya dry-run yang terverifikasi.

## 28. Checkpoint: P0 SINKRONISASI LINTAS PERANGKAT — data hanya ada di perangkat pencatat (2026-12-04)

### Laporan pemilik

"Dibuka di HP dan laptop dengan akun yang sama, data transaksinya berbeda. Data baru hanya
muncul di perangkat yang mencatat; perangkat lain tidak menerima."

### Akar masalah (dibuktikan dengan verifier, bukan dugaan)

1. **Lima dari dua belas kategori pengeluaran di UI tidak punya padanan di server**:
   'Lain-lain', 'Cicilan & Finansial', 'Belanja Pribadi & Fashion',
   'Keluarga, Anak & Orang Tua', 'Sedekah, Zakat & Sosial'.
   `js/api.js resolveCategoryId` MELEMPAR `Category not found for expense: <nama>`,
   sehingga transaksi tidak pernah terkirim ke server.
2. **Satu item membekukan seluruh antrean**: `processSyncQueue` memakai `break` untuk error
   item apa pun, sehingga semua transaksi SESUDAHNYA di perangkat itu tidak pernah terkirim —
   permanen, karena kategori itu tidak akan berubah dengan menunggu.
3. **Baris ganda di perangkat pencatat** selama item tertahan: baris yang sama muncul dari
   `extras` (item antrean) DAN `preservedLocalTransactions_` (salinan lokal).

Kenapa verifier lama tidak menangkapnya: semua mock `listCategories` mengembalikan hanya
'Gaji'/'Konsumsi' dan pengujian selalu memilih kategori itu. Mock harus memakai **daftar
kategori ASLI + aturan `assertActiveCategory_`** — lihat verifier baru di bawah.

### Perbaikan (commit `43d20a1`, token aset `?v=20261204d`)

- `backend/apps-script/Categories.gs`: seed 5 kategori yang hilang (idempoten; dipanggil
  `cashflowIssueToken_` pada setiap login, jadi akun lama ikut terisi pada login berikutnya).
- `js/api.js`: alias untuk 5 kategori tersebut + `resolveCategoryId` **tidak pernah**
  menggagalkan pengiriman transaksi (fallback ke kategori aktif pertama untuk tipe yang sama;
  id-nya dijamin sah milik pengguna).
- `js/app.js`: `break` HANYA untuk kegagalan jaringan; item gagal tetap tersimpan dan item
  lain tetap diproses; penghitung "perlu tindakan" tampil pada indikator.
- `js/store.js`: `dedupeById_` pada merge server⇄antrean (anti baris ganda).

### Bukti

- `test/category-contract.test.mjs` (baru): **3/4 → 4/4 lulus**; menjamin setiap kategori UI
  punya `categoryId` server yang sah — mencegah bug ini terulang.
- `tests/browser/cashflow-sync-convergence-verify.mjs` (baru, masuk daftar CORE):
  **5/12 → 13/13 lulus**, termasuk "dua perangkat dengan akun sama melihat data yang SAMA".
- Gerbang rilis: browser inti **29/29**, core 20/20, client-ref 11/11,
  staging-provisioner 13/13, e2e-smoke 8/8, e2e-edit 9/9.
- Live produksi: **16/16** pemeriksaan + 5 penanda kode rilis terdeteksi di GitHub Pages;
  workflow `Deploy Apps Script backend` sukses (kategori baru ter-seed saat login berikutnya).

### Cara membetulkan perangkat yang antreannya macet (untuk pemilik)

1. Buka aplikasi di tiap perangkat (kode baru termuat otomatis; aset memakai token baru).
2. **Keluar lalu masuk lagi sekali** di tiap perangkat — login men-seed 5 kategori baru di server.
3. Antrean yang macet akan terkirim otomatis; indikator di Pengaturan berubah menjadi
   "Semua Data Tersinkron". Tidak ada data hilang (item antrean tidak pernah dibuang).

### Pelajaran operasional (WAJIB untuk agen berikutnya)

1. **Mock yang terlalu ramah menyembunyikan bug produksi.** Mock `listCategories` dan aturan
   kategori harus mencerminkan data/aturan server sebenarnya, bukan versi yang dimudahkan.
2. **JANGAN menulis/mengedit berkas UTF-8 lewat PowerShell `Get-Content`/`Set-Content`.**
   PowerShell 5.1 membaca UTF-8 tanpa BOM sebagai Windows-1252 → mojibake + BOM (pernah
   merusak `index.html` lama dan `tests/run-all.mjs` pada sesi ini; keduanya diperbaiki).
   Gunakan tool `write`/`edit`, atau skrip Node dengan `readFile(..., 'utf8')` +
   `writeFile(..., 'utf8')`.
3. **Jangan memakai `node -e` untuk teks ber-kutip** (kutip rusak, pernah terjadi lagi).
   Tulis berkas skrip lebih dulu.
4. **Satu sesi browser per skenario verifier** (port CDP berbeda; tutup sesi sebelum membuka
   sesi berikutnya) supaya state/localStorage tidak saling mengotori.
5. **`break` pada antrean adalah risiko macet permanen.** Hanya kegagalan jaringan yang boleh
   menghentikan loop; kegagalan satu item harus diisolasi dan item tetap disimpan.

## 29. Checkpoint: Hapus Tabungan Lintas Perangkat + Ikon Panah Mobile (2026-12-04)

### Laporan pemilik

- "Tabungan dibuat di HP muncul di laptop (dan sebaliknya), tetapi menghapus tabungan di satu
  perangkat tidak menghilangkannya di perangkat lain."
- "Ikon panah pemasukan/pengeluaran benar di desktop, salah di mobile."

### Akar masalah 1 — hapus tabungan tidak tersinkron

1. `syncInvestmentsFromApi_` menarik `listInvestments` TANPA `includeVoided`, padahal backend
   MENANDAI baris yang dihapus sebagai `voided` (Investments.gs sudah mendukung `includeVoided`).
   Akibatnya perangkat lain tidak pernah menerima bukti hapus, dan `preservedLocalInvestments_`
   SELALU mempertahankan salinan lokal (tampil "pending") → tabungan yang sudah dihapus tetap
   tampil. (Jalur transaksi sudah benar: includeVoided + tombstone.)
2. `deleteInvestment` (UI) hanya mengirim void bila id BUKAN 'inv-…', tidak membatalkan create
   yang masih menunggu di antrean, dan tidak mencatat tombstone → tabungan yang dibuat offline
   lalu dihapus tetap terkirim ke server dan muncul kembali di semua perangkat.
3. `ensureVoidedOnServer_` tidak mengenali baris server lewat `clientRef` (id lokal belum
   sempat memakai identitas server).
4. Snapshot awal `processSyncQueue` melempar keluar saat offline (unhandled rejection).

### Akar masalah 2 — ikon panah di mobile

- Tombol header mobile "Rp Keluar"/"Rp Masuk" tidak punya ikon sama sekali (desktop punya).
- Ikon menu bawah "Pemasukan" memakai desain tray sendiri (bukan panah turun), dan kedua ikon
  navigasi belum memakai warna jenis transaksi (abu-abu bawaan navigasi).

### Perbaikan (commit `4dfe868`, token `?v=20261204e` untuk js/* DAN css/style.css)

- `js/store.js`: tarik bukti hapus tabungan (`includeVoided`) + catat tombstone + saring baris
  `voided`; `cancelPendingCreate(entityId, reason, kind)` mendukung jenis investment.
- `js/app.js`: `deleteInvestment` mencatat tombstone, membatalkan create tertunda, dan mengirim
  void ber-`clientRef`; `findServerRowForVoid_`/`ensureVoidedOnServer_` mengenali `clientRef`
  dan memakai id server hasil pencarian; jalur hapus transaksi juga membawa `clientRef`;
  snapshot server tidak lagi melempar keluar.
- `index.html`: tombol header mobile memakai panah naik/turun yang sama dengan desktop; menu
  bawah Pengeluaran = panah NAIK, Pemasukan = panah TURUN (geometri sama dengan kartu desktop).
- `css/style.css`: warna panah navigasi mobile (merah/hijau) DI DALAM breakpoint mobile →
  gaya desktop tidak berubah (diverifikasi pada 1280x900).

### Bukti

| Uji | Sebelum | Sesudah |
|---|---|---|
| `tests/browser/cashflow-savings-sync-verify.mjs` (baru, masuk CORE) | 11/16 | **16/16** |
| `tests/browser/cashflow-metric-icons-verify.mjs` (diperluas) | 29/33 | **33/33** |
| Browser inti (30 suite) | — | **30/30** |
| core / client-ref / kontrak kategori / staging provisioner | — | 20/20 · 11/11 · 4/4 · 13/13 |
| e2e-smoke / e2e-edit | — | 8/8 · 9/9 |
| Verifikasi live produksi (umum) | — | **16/16** |
| Verifikasi ikon LANGSUNG di produksi (`CF_URL=...`) | — | **33/33** |

Skenario verifier tabungan: buat & lihat lintas perangkat · hapus dua arah (HP→laptop,
laptop→HP) · tidak muncul kembali setelah refresh · tabungan lain tidak ikut terhapus ·
tabungan yang dibuat offline lalu dihapus tidak pernah terkirim · tanpa duplikat.

### Pelajaran operasional (tambahan untuk agen berikutnya)

1. **Mock harus memakai id seperti produksi.** Mock ber-id `inv-srv-…` membuat penilaian salah:
   produksi memakai UUID, sedangkan `deleteInvestment` lama memakai awalan `'inv-'` sebagai
   penanda id lokal — id mock yang mirip id lokal menyembunyikan bug nyata.
2. **Deteksi akhir baris harus DOMINAN, bukan `raw.includes('\r\n')`.** `index.html` memuat satu
   baris CRLF di antara ratusan LF; deteksi naif menyimpulkan CRLF sehingga semua anchor gagal.
3. **Blok pembantu tidak boleh diakhiri `return`** bila akan dirangkai (`MOCK(...) + BERSIHKAN +
   TARIK`): kode setelah `return` tidak pernah jalan dan membuat hasil verifier menyesatkan.
4. **Verifier yang diperbarui di workspace WAJIB disalin ulang ke repo sebelum gerbang
   dijalankan** (pernah terjadi: suite di repo masih versi lama sehingga gerbang tidak menguji
   pemeriksaan baru; sudah diperbaiki dengan commit `110781f`).

## 30. Checkpoint: Mojibake/Encoding & Ikon Jenis Transaksi (2026-12-04)

### Laporan pemilik

- Karakter rusak di sekitar tombol nominal cepat (`+000`, `+10rb`, `+25rb`, `+50rb`, `+100rb`).
- Karakter rusak di sekitar nominal transaksi.
- Ikon pemasukan/pengeluaran belum konsisten di mobile & desktop.

### Akar masalah (diukur verifier: 0/10 -> 32/33 -> 33/33)

1. **Double encoding (Windows-1252 ⇄ UTF-8).** `index.html` pernah disimpan sebagai
   Windows-1252 sehingga byte UTF-8 dibaca ulang dan rusak permanen. Lima titik:
   | Baris | Byte rusak | Seharusnya | Dampak ke pengguna |
   |---|---|---|---|
   | 255 | `C3 B0 C5 B8 E2 80 9C C2 B1` (`ðŸ“±`) | emoji ponsel | banner "Buka di Smartphone" |
   | 440 | `C3 B0 C5 B8 E2 80 99 C2 B0` (`ðŸ’°`) | emoji uang | **tepat di samping nominal** kartu Pemasukan |
   | 666 | `C3 A2 E2 82 AC E2 80 9D` (`â€”`) | em dash | baris "Masuk sebagai ..." |
   | 775, 866 | `C3 A2 C5 93 E2 80 A2` (`âœ•`) | tanda silang | **tepat di samping tombol nominal cepat** (modal transaksi & tabungan) |
2. **`js/auth.js:436` memuat U+FFFD** (`EF BF BD`) pada pesan "Menghubungi server…" — karakter
   aslinya sudah hilang permanen (bukan double encoding), tampil saat tombol "Tes Koneksi
   Server" diklik.
3. **Ikon daftar transaksi memakai emoji kategori**, bukan arah jenis transaksi, sehingga tidak
   konsisten dengan kartu ringkasan.

### Perbaikan (commit `dc24b21`, lalu `js/auth.js`; token aset `?v=20261204g`)

- Semua karakter rusak diganti **SVG inline / entitas HTML (ASCII murni)** sehingga tidak dapat
  rusak lagi oleh masalah encoding: ikon ponsel, panah turun pada kartu Pemasukan, ikon silang
  pada tombol hapus nominal, `&mdash;` untuk em dash, dan teks `...` untuk pesan auth.
- Kartu halaman **Pengeluaran** yang sebelumnya tanpa ikon kini memakai panah NAIK merah
  (`.metric-icon-wrap`, selaras halaman Pemasukan).
- **Daftar transaksi** memakai panah jenis transaksi: pemasukan = panah turun hijau,
  pengeluaran = panah naik merah (`.tx-icon-circle.is-income/.is-expense`). Kategori tetap
  tampil sebagai badge sehingga tidak ada informasi yang hilang. Peta `CATEGORY_ICONS` dihapus
  karena tidak lagi dipakai.

### Bukti

| Uji | Sebelum | Sesudah |
|---|---|---|
| `tests/browser/cashflow-encoding-icons-verify.mjs` (baru, masuk CORE) | **0/10** | **33/33** |
| Browser inti (31 suite) | 30/30 | **31/31** |
| core / client-ref / kontrak kategori / staging provisioner | — | 20/20 · 11/11 · 4/4 · 13/13 |
| e2e-smoke / e2e-edit | — | 8/8 · 9/9 |
| Verifikasi live produksi (umum) | — | **16/16** |
| Verifikasi encoding+ikon LANGSUNG di produksi | — | **32/32** |

Cakupan verifier: mojibake di seluruh teks halaman+modal, **pemeriksaan aset statis** (semua
js/css/html/sw bebas mojibake & U+FFFD — inilah yang menemukan bug `auth.js`), label **dan
fungsi** tombol nominal cepat (`+10rb/+25rb/+50rb/+100rb/+000`/hapus), format Rupiah
(`Rp 100.000`), ikon kartu ringkasan, kartu halaman Pemasukan & Pengeluaran, daftar transaksi,
serta pembuatan transaksi — diukur pada desktop 1280x900 dan mobile 390x844.

### Bukti visual (sebelum/sesudah)

`tools/shots-banding/banding-*.png` (kiri = sebelum, kanan = sesudah) untuk 8 pasangan
(ringkasan/modal/pemasukan/pengeluaran × desktop/mobile). Geometri modal **tidak** mengalami
regresi: desktop 500x568 → 500x569 px, mobile 366x607 → 366x608 px, tombol hapus nominal
50x31 → 38x32 px, `overflow = false` pada kedua viewport.

### Pelajaran operasional (tambahan)

1. **Periksa berkas yang DISAJIKAN, bukan hanya DOM.** Bug `auth.js` hanya muncul pada keadaan
   tertentu (setelah tombol diklik), jadi verifier berbasis DOM melewatkannya; pemindaian aset
   statis menangkapnya. Selalu sertakan pemeriksaan byte/karakter pada aset yang disajikan.
2. **Jangan pernah menyimpan berkas web dengan `Get-Content`/`Set-Content` PowerShell** (lihat
   §28 butir 2). Seluruh perbaikan encoding di repo ini memakai skrip Node dengan
   `readFile/writeFile(..., 'utf8')`.
3. **U+FFFD (`EF BF BD`) berbeda dari mojibake ganda.** U+FFFD = karakter sudah hilang permanen;
   mojibake = byte UTF-8 yang dibaca ulang. Keduanya harus dicari terpisah.
