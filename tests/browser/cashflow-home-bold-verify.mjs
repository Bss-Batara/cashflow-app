/** Uji Beranda: label & nominal kartu Total Kekayaan Bersih BOLD + PUTIH, rincian normal,
 *  dan teks indikator "Jangan Besar Pasak Daripada Tiang". */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9731;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-home2-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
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
  await sleep(500);
  const r = await evaluate(`
    window.app.navigateTo('dashboard'); window.app.render();
    await new Promise(r => setTimeout(r, 1000));
    const kartu = document.getElementById('mobile-networth-card');
    const cs = kartu ? getComputedStyle(kartu) : null;
    const label = kartu ? kartu.querySelector('.metric-label') : null;
    const nilai = kartu ? kartu.querySelector('.metric-value') : null;
    const csLabel = label ? getComputedStyle(label) : null;
    const csNilai = nilai ? getComputedStyle(nilai) : null;
    const csKartu = cs;
    // rincian Cash/Investment: elemen teks kecil di dalam kartu selain label & nilai
    const rincian = kartu ? [...kartu.querySelectorAll('.metric-sub, .text-xs, .networth-detail, [data-networth-detail]')] : [];
    const csRincian = rincian.map(e => ({ teks: (e.textContent || '').trim().slice(0, 24), berat: getComputedStyle(e).fontWeight, warna: getComputedStyle(e).color }));
    const view = document.getElementById('view-dashboard');
    const teksView = view ? view.innerText.replace(/\\s+/g, ' ') : '';
    const elStatus = [...(view ? view.querySelectorAll('*') : [])].find(e => e.children.length === 0 && /Besar Pasak/i.test(e.textContent || ''));
    return {
      latar: csKartu ? csKartu.backgroundColor : '',
      warnaLabel: csLabel ? csLabel.color : '', beratLabel: csLabel ? csLabel.fontWeight : '',
      warnaNilai: csNilai ? csNilai.color : '', beratNilai: csNilai ? csNilai.fontWeight : '',
      labelTeks: label ? label.textContent.trim() : '',
      jumlahRincian: rincian.length, csRincian: csRincian,
      teksStatus: elStatus ? elStatus.textContent.trim() : '',
      duplikatJangan: (teksView.match(/Jangan Jangan/g) || []).length,
      overflow: document.documentElement.scrollWidth - window.innerWidth
    };
  `);
  console.log('  data: ' + JSON.stringify(r).slice(0, 460));
  check('1) label kartu = "Total Kekayaan Bersih"', /Total Kekayaan Bersih/i.test(r.labelTeks), r.labelTeks);
  check('2) label BOLD (font-weight 600-900)', Number(r.beratLabel) >= 600 || r.beratLabel === 'bold', r.beratLabel);
  check('3) nominal Rp BOLD (font-weight 600-900)', Number(r.beratNilai) >= 600 || r.beratNilai === 'bold', r.beratNilai);
  check('4) teks kartu PUTIH (label & nominal)', r.warnaLabel === 'rgb(255, 255, 255)' && r.warnaNilai === 'rgb(255, 255, 255)', JSON.stringify({ label: r.warnaLabel, nilai: r.warnaNilai }));
  check('5) latar kartu tetap kuning emas', r.latar === 'rgb(245, 179, 1)', r.latar);
  check('6) rincian Cash/Investment (Kas + Nilai Investasi) NORMAL & putih', (r.csRincian || []).length >= 1 && r.csRincian.every(x => (Number(x.berat) < 600 || x.berat === 'normal') && x.warna === 'rgb(255, 255, 255)'), JSON.stringify(r.csRincian).slice(0, 200));
  check('7) teks indikator = "Jangan Besar Pasak Daripada Tiang" (tanpa duplikasi/tanda seru)', r.teksStatus === 'Jangan Besar Pasak Daripada Tiang' && r.duplikatJangan === 0, JSON.stringify(r.teksStatus));
  check('8) tanpa overflow', r.overflow <= 1, String(r.overflow));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI BERANDA (BOLD & TEKS): ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
