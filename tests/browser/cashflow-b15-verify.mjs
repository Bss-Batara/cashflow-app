/** Verifikasi Batch 15: tata letak bagian sync di Settings (desktop) + Android tetap utuh. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9861;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b15-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception'); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
const setVp = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 700 ? 2 : 1, mobile: w < 700 });
const probe = () => evaluate(`
  // titik status hanya tampil saat pengguna sudah login (body.cf-authed)
  document.body.classList.add('cf-authed');
  window.app.navigateTo('settings');
  const block = document.getElementById('pending-sync-indicator').parentElement;
  const hint = block.querySelector('.text-xs');
  const row = block.querySelector('.cf-sync-row');
  const dot = block.querySelector('.cf-sync-row .sync-status');
  const btn = block.querySelector('.cf-sync-row button');
  const ind = document.getElementById('pending-sync-indicator');
  const r = (el) => el.getBoundingClientRect();
  const hr = r(hint), rr = r(row), dr = r(dot), br = r(btn), ir = r(ind), pr = r(block);
  return {
    rowFound: !!row,
    dotLeftOfButton: dr.right <= br.left + 1,
    gapDotButton: Math.round(br.left - dr.right),
    alignedY: Math.abs((dr.top + dr.height / 2) - (br.top + br.height / 2)),
    instructionAboveRow: hr.bottom <= rr.top + 1,
    indicatorBelowRow: ir.top >= rr.bottom - 1,
    indicatorCompact: Math.round(ir.width) < Math.round(pr.width),
    indicatorLeftAligned: Math.abs(ir.left - rr.left) < 6,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    clipped: ir.right > window.innerWidth + 1 || dr.left < -1,
    dotVisible: getComputedStyle(dot).display !== 'none' && dr.width > 0,
    indWidth: Math.round(ir.width), blockWidth: Math.round(pr.width), indH: Math.round(ir.height),
    title: (ind.querySelector('.pending-sync-title') || {}).textContent || '',
    count: (document.getElementById('pending-sync-count') || {}).textContent || '',
    label: (document.getElementById('pending-sync-label') || {}).textContent || '',
    hint: (document.getElementById('pending-sync-hint') || {}).textContent || ''
  };
`);

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  /* ---------- DESKTOP ---------- */
  for (const vp of [{ w: 1280, h: 900 }, { w: 1660, h: 900 }]) {
    await setVp(vp.w, vp.h); await sleep(500);
    const d = await probe(); await sleep(200);
    check(`DESKTOP ${vp.w}: baris .cf-sync-row ada`, d.rowFound === true);
    check(`DESKTOP ${vp.w}: titik status berada di KIRI tombol`, d.dotLeftOfButton === true, `dot.right=${Math.round(d.gapDotButton)}px dari tombol`);
    check(`DESKTOP ${vp.w}: dot & tombol rapat (<= 12px)`, d.gapDotButton >= 0 && d.gapDotButton <= 12, `${d.gapDotButton}px`);
    check(`DESKTOP ${vp.w}: dot & tombol sejajar vertikal (<= 2px)`, d.alignedY <= 2, `${d.alignedY.toFixed(1)}px`);
    check(`DESKTOP ${vp.w}: teks instruksi DI ATAS baris`, d.instructionAboveRow === true);
    check(`DESKTOP ${vp.w}: indikator pending DI BAWAH baris tombol`, d.indicatorBelowRow === true);
    check(`DESKTOP ${vp.w}: indikator ringkas (lebar < kontainer) & rata kiri`, d.indicatorCompact === true && d.indicatorLeftAligned === true, JSON.stringify({ w: d.indWidth, parent: d.blockWidth }));
    check(`DESKTOP ${vp.w}: tanpa overflow/clipping`, d.overflow <= 1 && d.clipped === false, `overflow=${d.overflow}`);
    check(`DESKTOP ${vp.w}: isi indikator tetap benar`, /Data Lokal Belum Tersinkron|Semua Data Tersinkron/.test(d.title) && /data menunggu dikirim ke server/.test(d.label), JSON.stringify({ title: d.title, label: d.label }));
  }

  /* ---------- ANDROID (tidak boleh berubah) ---------- */
  for (const vp of [{ w: 360, h: 640 }, { w: 390, h: 844 }, { w: 414, h: 896 }]) {
    await setVp(vp.w, vp.h); await sleep(500);
    const m = await probe(); await sleep(200);
    check(`ANDROID ${vp.w}: indikator DI BAWAH baris tombol`, m.indicatorBelowRow === true);
    check(`ANDROID ${vp.w}: instruksi tetap DI ATAS`, m.instructionAboveRow === true);
    check(`ANDROID ${vp.w}: tanpa overflow/clipping`, m.overflow <= 1 && m.clipped === false, `overflow=${m.overflow}`);
    check(`ANDROID ${vp.w}: indikator proporsional (lebar <= viewport, tinggi wajar)`, m.indWidth <= vp.w && m.indH <= 170, JSON.stringify({ w: m.indWidth, h: m.indH }));
    check(`ANDROID ${vp.w}: dot & tombol tetap satu baris (rapat)`, m.gapDotButton >= -1 && m.gapDotButton <= 14, `${m.gapDotButton}px`);
  }
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi Batch 15 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 15: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
