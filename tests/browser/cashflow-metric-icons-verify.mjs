/**
 * cashflow-metric-icons-verify.mjs — IKON KARTU RINGKASAN (Pengeluaran & Pemasukan).
 *
 * Mengukur hasil NYATA di browser (bukan sekadar "kode terpasang"):
 *   A. Kartu "Total Pengeluaran" memakai ikon SVG panah NAIK; kartu "Total Pemasukan"
 *      memakai ikon SVG panah TURUN (bukan karakter Unicode yang bisa rusak).
 *   B. Warna ikon = merah/rose (#e11d48) & hijau (#059669); latar kontainer =
 *      rose-100 (#ffe4e6) & emerald-100 (#d1fae5) — dibaca dari computed style.
 *   C. Arah panah dibuktikan dengan PIKsel: lebar tinta di bagian atas vs bawah
 *      (panah naik = kepala di atas, panah turun = kepala di bawah).
 *   D. Geometri kontainer DIPERTAHANKAN: 36x36, radius 8px, sama dengan kartu lain;
 *      SVG 20x20; tidak ada overflow.
 *   E. Tidak ada karakter Unicode rusak (mojibake) pada kedua ikon maupun halaman.
 *   F. Diuji pada viewport desktop (1280x900) dan mobile (390x844).
 *
 * Prasyarat: server statis lokal jalan di http://127.0.0.1:3000.
 * Opsional: set CF_SHOT_DIR untuk menyimpan tangkapan layar bukti.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.CF_CDP_PORT || 9715);
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
/** Bisa diarahkan ke produksi: CF_URL=https://bss-batara.github.io/cashflow-app/ */
const URL_TARGET = process.env.CF_URL || 'http://127.0.0.1:3000/';
const SHOT_DIR = process.env.CF_SHOT_DIR || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => {
  results.push({ n, ok: Boolean(ok), d: String(d || '') });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`);
};

const PROFIL = `
  const wrap = (sel) => document.querySelector(sel);
  const info = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const svg = el.querySelector('svg');
    const rect = el.getBoundingClientRect();
    const sr = svg ? svg.getBoundingClientRect() : null;
    const num = (node, attr) => (node ? Number(node.getAttribute(attr)) : NaN);
    const line = svg ? svg.querySelector('line') : null;
    const poly = svg ? svg.querySelector('polyline') : null;
    return {
      teks: (el.textContent || '').trim(),
      adaSvg: Boolean(svg),
      stroke: svg ? getComputedStyle(svg).stroke : '',
      fill: svg ? getComputedStyle(svg).fill : '',
      bg: cs.backgroundColor,
      warna: cs.color,
      w: Math.round(rect.width), h: Math.round(rect.height),
      radius: cs.borderTopLeftRadius, padding: cs.padding,
      svgW: sr ? Math.round(sr.width) : 0, svgH: sr ? Math.round(sr.height) : 0,
      lineY1: num(line, 'y1'), lineY2: num(line, 'y2'),
      polyPoints: poly ? String(poly.getAttribute('points') || '') : '',
      overflow: el.scrollWidth > Math.ceil(rect.width) + 1 || el.scrollHeight > Math.ceil(rect.height) + 1
    };
  };
  const raster = async (el) => {
    const svg = el ? el.querySelector('svg') : null;
    if (!svg) return null;
    const clone = svg.cloneNode(true);
    clone.setAttribute('width', '48');
    clone.setAttribute('height', '48');
    clone.setAttribute('stroke', '#000000');
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg tidak dapat diraster')); img.src = url; });
    const c = document.createElement('canvas');
    c.width = 48; c.height = 48;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, 48, 48);
    const d = ctx.getImageData(0, 0, 48, 48).data;
    const tinta = (y0, y1) => {
      let n = 0;
      for (let y = y0; y < y1; y += 1) for (let x = 0; x < 48; x += 1) if (d[((y * 48) + x) * 4 + 3] > 40) n += 1;
      return n;
    };
    return { atas: tinta(0, 12), bawah: tinta(36, 48), total: tinta(0, 48) };
  };
`;

const ukur = async (evaluate) => evaluate(`
  ${PROFIL}
  const exp = wrap('#view-dashboard .metric-card.expense .metric-icon-wrap') || wrap('.metric-card.expense .metric-icon-wrap');
  const inc = wrap('#view-dashboard .metric-card.income .metric-icon-wrap') || wrap('.metric-card.income .metric-icon-wrap');
  const lain = wrap('.metric-card.netflow .metric-icon-wrap');
  const iExp = info(exp), iInc = info(inc), iLain = info(lain);
  return {
    exp: iExp, inc: iInc,
    lain: iLain ? { w: iLain.w, h: iLain.h, radius: iLain.radius } : null,
    rasterExp: await raster(exp),
    rasterInc: await raster(inc),
    mojibakeIkon: /\\u00e2\\u2020|\\u00c3|\\ufffd/.test(((exp ? exp.textContent : '') + (inc ? inc.textContent : ''))),
    mojibakeHalaman: (() => {
      const t = document.body.innerText || '';
      const temuan = [];
      if (/\\u00e2\\u2020/.test(t)) temuan.push('panah (\\u00e2\\u2020)');
      if (/\\u00f0\\u0178/.test(t)) temuan.push('emoji (\\u00f0\\u0178)');
      if (/\\u00e2\\u20ac/.test(t)) temuan.push('tanda baca (\\u00e2\\u20ac)');
      if (/\\ufffd/.test(t)) temuan.push('U+FFFD');
      return temuan;
    })()
  };
`);

const bukaSesi = async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cf-icon-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let page = null;
  for (let i = 0; i < 60 && !page; i += 1) {
    try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum siap */ }
    if (!page) await sleep(250);
  }
  if (!page) throw new Error('Chrome DevTools tidak tersedia');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 1; const pend = new Map(); const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140));
  });
  const send = (method, params = {}) => {
    const rid = id++;
    ws.send(JSON.stringify({ id: rid, method, params }));
    return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 25000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); });
  };
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal');
    return r.result.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  return { send, evaluate, errors, tutup: async () => { try { ws.close(); } catch { /* sudah */ } try { chrome.kill(); } catch { /* mati */ } await sleep(250); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } } };
};

const warna = (css) => {
  const m = String(css || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) } : null;
};
const merah = (c) => c && c.r > 180 && c.g < 90 && c.b < 120;
const hijau = (c) => c && c.g > 120 && c.r < 90;
const terang = (c) => c && c.r > 200 && c.g > 200 && c.b > 200;

const VP = [
  { label: 'desktop', w: 1280, h: 900 },
  { label: 'mobile', w: 390, h: 844 }
];

const sesi = [];
try {
  const S = await bukaSesi(); sesi.push(S);
  for (const vp of VP) {
    console.log(`--- ${vp.label} (${vp.w}x${vp.h}) ---`);
    await S.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 2, mobile: vp.label === 'mobile' });
    await S.send('Page.navigate', { url: URL_TARGET });
    await sleep(2800);
    // Pastikan panel Ringkasan aktif (overlay login bersifat position:fixed, jadi
    // geometri kartu di belakangnya tetap terukur apa adanya).
    await S.evaluate(`if (window.app && typeof window.app.navigateTo === 'function') window.app.navigateTo('dashboard'); return true;`).catch(() => { });
    await sleep(500);
    const m = await ukur(S.evaluate);

    check(`${vp.label}: kartu Pengeluaran & Pemasukan ditemukan`, Boolean(m.exp) && Boolean(m.inc), JSON.stringify({ exp: Boolean(m.exp), inc: Boolean(m.inc) }));
    if (!m.exp || !m.inc) continue;

    /* A. ikon SVG + tidak ada sisa karakter teks */
    check(`${vp.label}: ikon Pengeluaran = SVG (bukan karakter Unicode)`, m.exp.adaSvg === true && m.exp.teks === '', JSON.stringify({ svg: m.exp.adaSvg, teks: m.exp.teks }));
    check(`${vp.label}: ikon Pemasukan = SVG (bukan karakter Unicode)`, m.inc.adaSvg === true && m.inc.teks === '', JSON.stringify({ svg: m.inc.adaSvg, teks: m.inc.teks }));

    /* A2. arah panah dari koordinat: pengeluaran naik (bawah→atas), pemasukan turun */
    check(`${vp.label}: Pengeluaran = panah NAIK (y: ${m.exp.lineY1}→${m.exp.lineY2})`,
      Number.isFinite(m.exp.lineY1) && m.exp.lineY1 > m.exp.lineY2, JSON.stringify({ y1: m.exp.lineY1, y2: m.exp.lineY2, points: m.exp.polyPoints }));
    check(`${vp.label}: Pemasukan = panah TURUN (y: ${m.inc.lineY1}→${m.inc.lineY2})`,
      Number.isFinite(m.inc.lineY1) && m.inc.lineY1 < m.inc.lineY2, JSON.stringify({ y1: m.inc.lineY1, y2: m.inc.lineY2, points: m.inc.polyPoints }));

    /* A3. bukti piksel: kepala panah (tinta terbanyak) di atas vs bawah */
    check(`${vp.label}: bukti piksel arah panah (naik: atas>bawah, turun: bawah>atas)`,
      Boolean(m.rasterExp) && Boolean(m.rasterInc) && m.rasterExp.atas > m.rasterExp.bawah && m.rasterInc.bawah > m.rasterInc.atas,
      JSON.stringify({ pengeluaran: m.rasterExp, pemasukan: m.rasterInc }));

    /* B. warna ikon & latar kontainer */
    const expIkon = warna(m.exp.stroke), incIkon = warna(m.inc.stroke);
    const expBg = warna(m.exp.bg), incBg = warna(m.inc.bg);
    check(`${vp.label}: warna ikon Pengeluaran merah/rose (#e11d48)`, merah(expIkon) && merah(warna(m.exp.warna)), JSON.stringify({ stroke: m.exp.stroke, color: m.exp.warna }));
    check(`${vp.label}: warna ikon Pemasukan hijau (#059669)`, hijau(incIkon) && hijau(warna(m.inc.warna)), JSON.stringify({ stroke: m.inc.stroke, color: m.inc.warna }));
    check(`${vp.label}: latar kontainer Pengeluaran rose muda (#ffe4e6)`, terang(expBg) && expBg.r > expBg.g && expBg.r > 240, JSON.stringify(expBg));
    check(`${vp.label}: latar kontainer Pemasukan hijau muda (#d1fae5)`, terang(incBg) && incBg.g > incBg.b && incBg.g > 230, JSON.stringify(incBg));

    /* D. geometri dipertahankan */
    const samaDenganKartuLain = m.lain && m.exp.w === m.lain.w && m.exp.h === m.lain.h && m.exp.radius === m.lain.radius;
    check(`${vp.label}: geometri kontainer dipertahankan (${m.exp.w}x${m.exp.h}, radius ${m.exp.radius})`, m.exp.w === 36 && m.exp.h === 36 && m.exp.radius === '8px' && m.inc.w === 36 && m.inc.h === 36 && samaDenganKartuLain === true,
      JSON.stringify({ exp: [m.exp.w, m.exp.h, m.exp.radius], inc: [m.inc.w, m.inc.h, m.inc.radius], lain: m.lain }));
    check(`${vp.label}: ukuran ikon SVG 20x20 & tidak overflow`, m.exp.svgW === 20 && m.exp.svgH === 20 && m.inc.svgW === 20 && m.inc.svgH === 20 && m.exp.overflow === false && m.inc.overflow === false,
      JSON.stringify({ exp: [m.exp.svgW, m.exp.svgH, m.exp.overflow], inc: [m.inc.svgW, m.inc.svgH, m.inc.overflow] }));

    /* E. tidak ada mojibake PADA KEDUA IKON (scope permintaan ini) */
    check(`${vp.label}: kedua ikon bebas karakter Unicode rusak (mojibake)`, m.mojibakeIkon === false, String(m.mojibakeIkon));
    console.log(m.mojibakeHalaman.length
      ? `  [INFO] ${vp.label}: mojibake DI LUAR dua ikon ini (tidak diubah — di luar scope permintaan): ${m.mojibakeHalaman.join(', ')}`
      : `  [INFO] ${vp.label}: seluruh halaman bebas mojibake`);

    /* F. IKON PANAH PADA UI KHUSUS MOBILE (header mobile + navigasi bawah) */
    const nav = await S.evaluate(`
      ${PROFIL}
      const cek = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const svg = el.tagName.toLowerCase() === 'svg' ? el : el.querySelector('svg');
        const cs = svg ? getComputedStyle(svg) : null;
        const line = svg ? svg.querySelector('line') : null;
        const rect = el.getBoundingClientRect();
        return {
          adaSvg: Boolean(svg),
          teks: (el.textContent || '').trim(),
          terlihat: rect.width > 0 && rect.height > 0,
          tampil: getComputedStyle(el).display,
          stroke: cs ? cs.stroke : '',
          warna: cs ? cs.color : '',
          y1: line ? Number(line.getAttribute('y1')) : NaN,
          y2: line ? Number(line.getAttribute('y2')) : NaN
        };
      };
      return {
        headerKeluar: cek('.mobile-header .btn-rp-keluar'),
        headerMasuk: cek('.mobile-header .btn-rp-masuk'),
        navKeluar: cek('.mobile-nav-item[data-view="expenses"] svg'),
        navMasuk: cek('.mobile-nav-item[data-view="income"] svg'),
        wadahHeader: cek('.mobile-header'),
        wadahNav: cek('.mobile-nav'),
        desktopKeluar: cek('.desktop-header .btn-rp-keluar'),
        desktopMasuk: cek('.desktop-header .btn-rp-masuk')
      };
    `);

    if (vp.label === 'mobile') {
      check('mobile: tombol header "Rp Keluar" memakai panah NAIK (putih, selaras desktop)',
        Boolean(nav.headerKeluar) && nav.headerKeluar.adaSvg === true && nav.headerKeluar.y1 > nav.headerKeluar.y2 && /255, 255, 255/.test(nav.headerKeluar.stroke),
        JSON.stringify(nav.headerKeluar));
      check('mobile: tombol header "Rp Masuk" memakai panah TURUN (putih, selaras desktop)',
        Boolean(nav.headerMasuk) && nav.headerMasuk.adaSvg === true && nav.headerMasuk.y1 < nav.headerMasuk.y2 && /255, 255, 255/.test(nav.headerMasuk.stroke),
        JSON.stringify(nav.headerMasuk));
      check('mobile: menu "Pengeluaran" = panah NAIK berwarna merah (#e11d48)',
        Boolean(nav.navKeluar) && nav.navKeluar.adaSvg === true && nav.navKeluar.teks === '' && nav.navKeluar.y1 > nav.navKeluar.y2 && merah(warna(nav.navKeluar.stroke)),
        JSON.stringify(nav.navKeluar));
      check('mobile: menu "Pemasukan" = panah TURUN berwarna hijau (#059669)',
        Boolean(nav.navMasuk) && nav.navMasuk.adaSvg === true && nav.navMasuk.teks === '' && nav.navMasuk.y1 < nav.navMasuk.y2 && hijau(warna(nav.navMasuk.stroke)),
        JSON.stringify(nav.navMasuk));
    } else {
      check('desktop: UI khusus mobile TIDAK tampil (gaya desktop tidak berubah)',
        Boolean(nav.wadahHeader) && nav.wadahHeader.tampil === 'none' && Boolean(nav.wadahNav) && nav.wadahNav.tampil === 'none',
        JSON.stringify({ header: nav.wadahHeader && nav.wadahHeader.tampil, nav: nav.wadahNav && nav.wadahNav.tampil }));
      check('desktop: tombol header "Rp Keluar" (naik) & "Rp Masuk" (turun) tetap putih seperti sebelumnya',
        Boolean(nav.desktopKeluar) && nav.desktopKeluar.adaSvg === true && nav.desktopKeluar.y1 > nav.desktopKeluar.y2 && /255, 255, 255/.test(nav.desktopKeluar.stroke) &&
        Boolean(nav.desktopMasuk) && nav.desktopMasuk.adaSvg === true && nav.desktopMasuk.y1 < nav.desktopMasuk.y2 && /255, 255, 255/.test(nav.desktopMasuk.stroke),
        JSON.stringify({ keluar: nav.desktopKeluar && nav.desktopKeluar.stroke, masuk: nav.desktopMasuk && nav.desktopMasuk.stroke }));
    }

    if (SHOT_DIR) {
      try {
        // Overlay login menutupi dasbor (position:fixed) — untuk BUKTI GAMBAR saja,
        // overlay disembunyikan agar tangkapan layar menampilkan kartu yang diuji.
        await S.evaluate(`const l = document.getElementById('cf-login'); if (l) l.hidden = true; return true;`).catch(() => { });
        await sleep(250);
        const box = await S.evaluate(`
          ${PROFIL}
          const grid = document.querySelector('#view-dashboard .grid-4') || document.querySelector('.grid-4');
          const r = grid.getBoundingClientRect();
          return { x: Math.max(0, Math.round(r.left) - 6), y: Math.max(0, Math.round(r.top) - 6), width: Math.round(r.width) + 12, height: Math.round(r.height) + 12 };
        `);
        const shot = await S.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 } });
        const file = join(SHOT_DIR, `metric-icons-${vp.label}.png`);
        const png = Buffer.from(shot.data, 'base64');
        writeFileSync(file, png);
        // Skala nyata gambar dihitung dari header IHDR (lebar/tinggi PNG) dibanding clip,
        // supaya koordinat potongan selalu tepat apa pun deviceScaleFactor-nya.
        const skalaX = png.readUInt32BE(16) / box.width;
        const skalaY = png.readUInt32BE(20) / box.height;
        const skala = (skalaX + skalaY) / 2;
        const rel = await S.evaluate(`
          ${PROFIL}
          const e = wrap('#view-dashboard .metric-card.expense .metric-icon-wrap') || wrap('.metric-card.expense .metric-icon-wrap');
          const i = wrap('#view-dashboard .metric-card.income .metric-icon-wrap') || wrap('.metric-card.income .metric-icon-wrap');
          const r = (el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
          return { exp: r(e), inc: r(i) };
        `);
        const gambar = { x: box.x, y: box.y, skala };
        const px = (r) => ({ x: (r.x - gambar.x) * skala, y: (r.y - gambar.y) * skala, w: r.w * skala, h: r.h * skala });
        const kotakExp = px(rel.exp);
        const kotakInc = px(rel.inc);
        writeFileSync(`${file}.json`, JSON.stringify({ gambar, skala, ukuranPng: [png.readUInt32BE(16), png.readUInt32BE(20)], pengeluaran: kotakExp, pemasukan: kotakInc }, null, 2) + '\n', 'utf8');
        console.log(`  [bukti] tangkapan layar: ${file} (skala ${skala.toFixed(3)}x)`);
        console.log(`  [bukti] rect ikon (piksel gambar): pengeluaran=${JSON.stringify(kotakExp)} pemasukan=${JSON.stringify(kotakInc)}`);
      } catch (error) {
        console.log(`  [bukti] tangkapan layar gagal: ${error.message}`);
      }
    }
  }
  check('tanpa exception JavaScript', sesi.every((s) => s.errors.length === 0), JSON.stringify(sesi.map((s) => s.errors.slice(0, 1)).filter((e) => e.length)));
} catch (error) {
  check('verifikasi ikon kartu berjalan', false, error.message);
} finally {
  for (const s of sesi) await s.tutup();
}

const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI IKON KARTU RINGKASAN: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
