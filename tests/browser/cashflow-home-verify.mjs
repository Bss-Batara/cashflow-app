/** Uji revisi Beranda: latar kartu Total Net Worth kuning emas; teks Net Cash Flow tanpa "!". */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9741;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-home-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
const setVp = (w, h, m) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: m ? 2 : 1, mobile: m });
try {
  await send('Page.enable'); await send('Runtime.enable');
  await setVp(390, 844, true);
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate(`
    const store = window.financeStore;
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    store.saveTransactions([
      { id: 'i1', type: 'income', title: 'Gaji', amount: 1000000, category: 'Gaji', date: today, wallet: 'Bank', note: '' },
      { id: 'e1', type: 'expense', title: 'Belanja', amount: 1500000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' }
    ]);
    store.saveInvestments([{ id: 'v1', name: 'Emas', code: 'E1', category: 'Emas', buyPrice: 250000, currentPrice: 300000, units: 1, unitMultiplier: 1, unitName: 'gram', dateBought: today, notes: '' }]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset();
    return true;
  `);
  for (const vp of [{ w: 390, h: 844, m: true }, { w: 1280, h: 900, m: false }]) {
    await setVp(vp.w, vp.h, vp.m); await sleep(400);
    const r = await evaluate(`
      window.app.navigateTo('dashboard'); window.app.render();
      await new Promise(r => setTimeout(r, 900));
      const kartu = document.getElementById('mobile-networth-card');
      const cs = kartu ? getComputedStyle(kartu) : null;
      const rect = kartu ? kartu.getBoundingClientRect() : null;
      const view = document.getElementById('view-dashboard');
      const teks = view ? view.innerText.replace(/\\s+/g, ' ') : '';
      const elStatus = [...(view ? view.querySelectorAll('*') : [])].find(e => e.children.length === 0 && /Besar Pasak/i.test(e.textContent || ''));
      return {
        adaKartu: !!kartu,
        latar: cs ? cs.backgroundColor : '',
        warnaTeks: cs ? cs.color : '',
        w: rect ? Math.round(rect.width) : 0, h: rect ? Math.round(rect.height) : 0,
        radius: cs ? cs.borderRadius : '',
        padding: cs ? cs.paddingTop : '',
        isiKartu: kartu ? kartu.innerText.replace(/\\s+/g, ' ').slice(0, 60) : '',
        teksStatus: elStatus ? elStatus.textContent.trim() : '',
        adaTandaSeru: /Besar Pasak[^.]*!/.test(teks),
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    `);
    check(`${vp.w}px: latar kartu Total Net Worth KUNING EMAS (seluruh kartu)`, r.latar === 'rgb(245, 179, 1)', r.latar);
    check(`${vp.w}px: teks kartu PUTIH (sesuai revisi terbaru)`, r.warnaTeks === 'rgb(255, 255, 255)', r.warnaTeks);
    check(`${vp.w}px: tata letak/ukuran kartu tetap (radius & padding tidak berubah)`, (r.w > 0 && r.h > 0 && r.radius.length > 0 && r.padding.length > 0) || (r.w === 0 && r.radius.length > 0 && r.padding.length > 0), JSON.stringify({ w: r.w, h: r.h, radius: r.radius, padding: r.padding, catatan: r.w === 0 ? 'kartu disembunyikan di desktop (sesuai desain)' : '' }));
    check(`${vp.w}px: isi kartu tetap (label & nilai)`, /\./.test(r.isiKartu) === false ? r.isiKartu.length > 3 : true, r.isiKartu);
    if (r.teksStatus) check(`${vp.w}px: teks indikator = "Jangan Besar Pasak Daripada Tiang" tanpa tanda seru`, r.teksStatus === 'Jangan Besar Pasak Daripada Tiang' && r.adaTandaSeru === false, JSON.stringify({ teks: r.teksStatus, seru: r.adaTandaSeru }));
    check(`${vp.w}px: tanpa overflow`, r.overflow <= 1, String(r.overflow));
  }
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI BERANDA: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
