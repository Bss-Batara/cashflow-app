# CashFlow — Aplikasi Android & iPhone

## Cara 0 — PALING MUDAH: unduh APK hasil build otomatis (tanpa install apa pun)

Repo ini sudah memiliki workflow GitHub Actions yang **membangun APK di cloud**:

1. Buka repo di GitHub → tab **Actions** → pilih **Build Android APK** → tombol **Run workflow** → **Run**.
2. Tunggu ±3–5 menit sampai selesai (tanda centang hijau).
3. Buka hasil run tersebut → bagian **Artifacts** → unduh **app-debug-apk** (berisi `app-debug.apk`).
4. Kirim APK ke HP Android → pasang (izinkan "sumber tidak dikenal").

> APK ini adalah **debug build** (cocok untuk pemakaian pribadi/uji). Untuk Play Store, pakai Cara 2 (build rilis dengan keystore).
> Untuk iPhone tetap diperlukan macOS + Xcode (Cara 3) — atau pakai Cara 1 (PWA) yang sudah bisa dipasang hari ini.

---

Dokumen ini menjelaskan **tiga cara** memakai CashFlow sebagai aplikasi di HP.
Pilih sesuai kebutuhan. Yang paling cepat: **Cara 1 (PWA)** — bisa dipakai hari ini juga.

---

## Cara 1 — Pasang sebagai aplikasi (PWA) — TANPA build, TANPA Play Store

Aplikasi sudah **installable** karena sudah memiliki `manifest.json`, ikon, dan service worker (offline).

- **Android (Chrome)**: buka `https://bss-batara.github.io/cashflow-app/` → menu **⋮** → **Instal aplikasi / Tambahkan ke layar utama**.
- **iPhone (Safari)**: buka alamat yang sama → tombol **Bagikan** → **Tambahkan ke Layar Utama**.
- Hasilnya: ikon CashFlow di layar HP, terbuka **tanpa address bar** (standalone), **tetap bisa dipakai offline**, dan data tersimpan di perangkat + tersinkron ke Google Spreadsheet saat online.

> Catatan iOS: wajib memakai **Safari** (bukan Chrome) untuk dapat "Tambahkan ke Layar Utama".

---

## Cara 2 — APK Android (butuh komputer + Android Studio)

Prasyarat di komputer Anda: **Node.js 18+**, **Android Studio** (berisi JDK + Android SDK), koneksi internet.

```bat
:: 1) masuk ke folder proyek
cd D:\2026\24_CLOUDE\7_Cashflow-app

:: 2) pasang Capacitor (sekali saja)
npm run cap:install

:: 3) inisialisasi + tambahkan platform Android (sekali saja)
npx cap init "CashFlow" com.bssbatara.cashflow --web-dir=.
npm run cap:add:android

:: 4) salin berkas web terbaru ke proyek Android
npm run cap:sync

:: 5) build APK debug (hasil: android\app\build\outputs\apk\debug\app-debug.apk)
npm run android:apk
```

- **Pasang ke HP**: aktifkan *USB debugging*, lalu `adb install -r android\app\build\outputs\apk\debug\app-debug.apk`, atau kirim APK ke HP dan pasang manual (izin "sumber tidak dikenal").
- **APK rilis (Play Store)**: buat keystore lalu
  ```bat
  cd android
  gradlew.bat bundleRelease
  ```
  hasilnya `android\app\build\outputs\bundle\release\app-release.aab` (unggah ke Play Console).

**Catatan penting**: aplikasi ini memanggil Google Apps Script. Agar berjalan di dalam APK, pastikan URL Web App GAS dapat diakses publik (Anyone) — sudah demikian pada deployment Anda saat ini.

---

## Cara 3 — iPhone (butuh macOS + Xcode)

Prasyarat: **macOS**, **Xcode**, akun **Apple Developer** (untuk distribusi/TestFlight).

```bash
cd /path/ke/7_Cashflow-app
npm run cap:install
npx cap init "CashFlow" com.bssbatara.cashflow --web-dir=.
npm run cap:add:ios
npm run cap:sync
npm run ios:open          # membuka Xcode
```

Di Xcode: pilih **Team** (akun developer) → **Product ▸ Archive** → **Distribute App** → *App Store Connect* (IPA diunggah) atau *Ad Hoc* (IPA untuk perangkat terdaftar).

> iPhone **tidak** bisa memasang IPA tanpa tanda tangan Apple. Untuk pemakaian pribadi cepat, gunakan **Cara 1 (PWA)** — gratis, bisa langsung dipakai.

---

## Berkas yang menyiapkan aplikasi mobile

| Berkas | Fungsi |
|---|---|
| `manifest.json` | Nama, ikon, warna, mode standalone, pintasan (shortcut) |
| `icon-192.png`, `icon-512.png` | Ikon aplikasi Android |
| `icon-maskable-512.png` | Ikon adaptif Android (tidak terpotong) |
| `apple-touch-icon.png` | Ikon iPhone/iPad |
| `sw.js` | Service worker: aplikasi tetap jalan offline |
| `capacitor.config.json` | Konfigurasi pembungkus Android/iOS |
| `package.json` | Skrip build (`cap:*`, `android:apk`, `ios:open`) |

---

## Setelah ada versi baru aplikasi web

Pembungkus Android/iOS memuat berkas dari proyek ini. Jadi setiap kali aplikasi web diperbarui:

```bat
git pull
npm run cap:sync
npm run android:apk     :: atau npm run ios:open lalu Archive
```

Untuk pengguna **PWA**, pembaruan otomatis: cukup buka aplikasi (service worker mengambil versi terbaru).
