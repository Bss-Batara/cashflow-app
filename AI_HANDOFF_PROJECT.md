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
3. **Backend hanya diubah bila pemilik mengizinkan & meng-deploy** dari editor Apps Script.
   (Kasus `includeVoided` sudah ada di kode backend repo, jadi klien aman walau belum di-deploy.)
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
