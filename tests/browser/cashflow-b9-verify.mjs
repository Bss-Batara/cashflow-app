/** Verifikasi B9-01 (eye toggle reset password) + B9-04/B9-05 (geometri modal mobile) + P0 (sumber). */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:3000/';
const PORT = 9761;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b9-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception'); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: APP_URL });
  await sleep(3000);

  /* P0: sumber memakai aksi server yang benar */
  const src = await evaluate(`
    const scripts = [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'));
    const js = await (await fetch('/js/app.js')).text();
    return { hasBadList: js.includes("api.get('list')"), hasSyncFromApi: js.includes('await window.financeStore.syncFromApi();'), hasSavingsPull: js.includes('syncInvestmentsFromApi_') };
  `);
  check('P0: aksi tidak didukung "list" sudah tidak dipakai', src.hasBadList === false);
  check('P0: sinkronisasi memakai jalur benar + menarik tabungan', src.hasSyncFromApi === true && src.hasSavingsPull === true);

  /* B9-01: eye toggle pada Reset Password (independen) */
  await evaluate(`
    // tampilkan form reset password seperti kondisi nyata
    const panel = document.querySelector('#cf-reset-pass')?.closest('form, .cf-login-panel, div');
    if (panel) panel.style.display = '';
    return true;
  `);
  await sleep(600);
  const eye = await evaluate(`
    const a = document.getElementById('cf-reset-pass');
    const b = document.getElementById('cf-reset-pass2');
    if (!a || !b) return { missing: true };
    const btnA = a.parentElement.querySelector('.cf-pw-toggle');
    const btnB = b.parentElement.querySelector('.cf-pw-toggle');
    const r = (el) => { const x = el.getBoundingClientRect(); return { w: Math.round(x.width), h: Math.round(x.height), right: Math.round(x.right), top: Math.round(x.top) }; };
    const before = { a: a.type, b: b.type };
    if (btnA) btnA.click();
    const afterA = { a: a.type, b: b.type };
    if (btnB) btnB.click();
    const afterB = { a: a.type, b: b.type };
    if (btnA) btnA.click();
    const backA = { a: a.type, b: b.type };
    return {
      hasA: !!btnA, hasB: !!btnB, before: before, afterA: afterA, afterB: afterB, backA: backA,
      size: btnA ? r(btnA) : null, inputW: Math.round(a.getBoundingClientRect().width),
      cssW: btnA ? getComputedStyle(btnA).width : '',
      cssH: btnA ? getComputedStyle(btnA).height : '',
      inputPadRight: getComputedStyle(a).paddingRight,
      overlapsText: btnA ? (btnA.getBoundingClientRect().left > a.getBoundingClientRect().left) : false
    };
  `);
  check('B9-01: kedua field punya ikon mata', eye.hasA === true && eye.hasB === true, JSON.stringify(eye).slice(0, 120));
  check('B9-01: toggle pertama hanya mengubah field pertama', eye.afterA && eye.afterA.a === 'text' && eye.afterA.b === 'password', JSON.stringify(eye.afterA));
  check('B9-01: toggle kedua hanya mengubah field kedua', eye.afterB && eye.afterB.a === 'text' && eye.afterB.b === 'text', JSON.stringify(eye.afterB));
  check('B9-01: toggle bisa dikembalikan ke password', eye.backA && eye.backA.a === 'password', JSON.stringify(eye.backA));
  check('B9-01: ikon mata berukuran layak & tidak menutupi teks (computed style)', parseFloat(eye.cssW) >= 28 && parseFloat(eye.cssH) >= 28 && parseFloat(eye.inputPadRight) >= 40, JSON.stringify({ w: eye.cssW, h: eye.cssH, pad: eye.inputPadRight }));

  /* B9-04: modal Rp Nabung di mobile */
  await evaluate("window.app.openInvestModal(); return true;");
  await sleep(700);
  const invest = await evaluate(`
    const modal = document.getElementById('invest-modal');
    const content = modal.querySelector('.modal-content');
    const r = content.getBoundingClientRect();
    const btn = modal.querySelector('button[type="submit"], .btn-primary');
    const br = btn ? btn.getBoundingClientRect() : null;
    return {
      top: Math.round(r.top), bottom: Math.round(window.innerHeight - r.bottom), h: Math.round(r.height), vh: window.innerHeight,
      clipped: r.top < 0 || r.bottom > window.innerHeight + 1,
      buttonVisible: br ? (br.top >= 0 && br.bottom <= window.innerHeight + 1) : false,
      scrollable: content.scrollHeight >= content.clientHeight
    };
  `);
  check('B9-04: modal Rp Nabung naik ke atas & tidak menempel dasar layar', invest.top <= 24 && invest.bottom > 20, JSON.stringify({ top: invest.top, bottom: invest.bottom }));
  check('B9-04: modal tidak terpotong & tinggi efisien', invest.clipped === false && invest.h <= invest.vh, JSON.stringify({ h: invest.h, vh: invest.vh }));
  check('B9-04: tombol simpan tetap terjangkau', invest.buttonVisible === true, JSON.stringify({ visible: invest.buttonVisible }));
  await evaluate("window.app.closeInvestModal(); return true;");
  await sleep(300);

  /* B9-05: modal Date Range di beberapa ukuran mobile */
  for (const vp of [{ w: 390, h: 844 }, { w: 360, h: 640 }, { w: 414, h: 896 }]) {
    await send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 2, mobile: true });
    await sleep(300);
    await evaluate("window.cashflowDateRange.__open(); return true;");
    await sleep(400);
    const m = await evaluate(`
      const modal = document.getElementById('range-modal');
      const content = modal.querySelector('.modal-content');
      modal.classList.add('active');
      const r = content.getBoundingClientRect();
      const cs = getComputedStyle(content);
      const radius = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
      const allRounded = radius.every(v => parseFloat(v) >= 8);
      const centerX = Math.abs((r.left + r.width / 2) - window.innerWidth / 2) <= 3;
      const centerY = Math.abs((r.top + r.height / 2) - window.innerHeight / 2) <= 24;
      return {
        allRounded: allRounded, radius: radius, centerX: centerX, centerY: centerY,
        clipped: r.top < 0 || r.bottom > window.innerHeight + 1,
        top: Math.round(r.top), bottom: Math.round(window.innerHeight - r.bottom),
        hasReset: !!document.getElementById('range-reset'), hasClose: !!document.getElementById('range-close'), hasConfirm: !!document.getElementById('range-confirm'),
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    `);
    check(`B9-05 ${vp.w}x${vp.h}: semua sudut membulat`, m.allRounded === true, JSON.stringify(m.radius));
    check(`B9-05 ${vp.w}x${vp.h}: terpusat horizontal & vertikal`, m.centerX === true && m.centerY === true, JSON.stringify({ x: m.centerX, y: m.centerY, top: m.top, bottom: m.bottom }));
    check(`B9-05 ${vp.w}x${vp.h}: tidak terpotong & tidak menempel dasar`, m.clipped === false && m.bottom > 20, JSON.stringify({ top: m.top, bottom: m.bottom }));
    check(`B9-05 ${vp.w}x${vp.h}: Reset/Close/Confirm lengkap & tanpa overflow`, m.hasReset && m.hasClose && m.hasConfirm && m.overflow <= 1, JSON.stringify({ reset: m.hasReset, overflow: m.overflow }));
    await evaluate("document.getElementById('range-close').click(); return true;");
    await sleep(200);
  }
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi B9 berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 9 UI: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
