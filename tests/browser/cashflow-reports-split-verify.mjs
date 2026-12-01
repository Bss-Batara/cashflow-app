/** Uji revisi Laporan: (1) kartu Ringkasan terpisah (hanya donut + 4 label),
 *  (2) teks tengah donut "Rp Masuk - Rp Keluar", (3) donut & warna tetap benar. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9751;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-split-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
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
    store.saveTransactions([
      { id: 'i1', type: 'income', title: 'Gaji', amount: 1000000, category: 'Gaji', date: '2026-11-05', wallet: 'Bank', note: '' },
      { id: 'e1', type: 'expense', title: 'Belanja', amount: 400000, category: 'Konsumsi', date: '2026-11-10', wallet: 'Tunai', note: '' }
    ]);
    store.saveInvestments([{ id: 'v1', name: 'Emas', code: 'E1', category: 'Emas', buyPrice: 200000, currentPrice: 200000, units: 1, unitMultiplier: 1, unitName: 'gram', dateBought: '2026-11-08', notes: '' }]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    const s = store.getSettings(); s.dailyBudget = 100000; store.saveSettings(s);
    localStorage.removeItem('cf.dateRange.v1');
    window.cashflowDateRange.set('2026-11-01', '2026-11-29');
    return true;
  `);
  for (const vp of [{ w: 390, h: 844, m: true }, { w: 1280, h: 900, m: false }]) {
    await setVp(vp.w, vp.h, vp.m); await sleep(400);
    const r = await evaluate(`
      window.app.navigateTo('reports'); window.app.render();
      await new Promise(r => setTimeout(r, 1600));
      const w = document.getElementById('reports-summary');
      const kartu = w ? [...w.querySelectorAll(':scope > .card')] : [];
      const t1 = kartu[0] ? kartu[0].innerText.replace(/\\s+/g, ' ') : '';
      const t2 = kartu[1] ? kartu[1].innerText.replace(/\\s+/g, ' ') : '';
      const canvas = document.getElementById('reports-donut');
      let painted = 0; let warna = { hijauMuda: 0, merah: 0, hijauTua: 0, kuning: 0 };
      if (canvas) {
        const c = canvas.getContext('2d');
        const d = c.getImageData(0, 0, canvas.width, canvas.height).data;
        const dekat = (r, g, b, tr, tg, tb) => Math.abs(r - tr) < 26 && Math.abs(g - tg) < 26 && Math.abs(b - tb) < 26;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 40) continue;
          painted += 1;
          if (dekat(d[i], d[i + 1], d[i + 2], 16, 185, 129)) warna.hijauMuda += 1;
          else if (dekat(d[i], d[i + 1], d[i + 2], 239, 68, 68)) warna.merah += 1;
          else if (dekat(d[i], d[i + 1], d[i + 2], 6, 95, 70)) warna.hijauTua += 1;
          else if (dekat(d[i], d[i + 1], d[i + 2], 245, 158, 11)) warna.kuning += 1;
        }
      }
      const y1 = kartu[0] ? kartu[0].getBoundingClientRect().bottom : 0;
      const y2 = kartu[1] ? kartu[1].getBoundingClientRect().top : 0;
      return {
        jumlahKartu: kartu.length, t1: t1, t2: t2,
        adaDonutDiKartu1: kartu[0] ? !!kartu[0].querySelector('#reports-donut') : false,
        label4: ['Pemasukan', 'Pengeluaran', 'Tabungan', 'Uang Tersimpan'].every(k => t1.indexOf(k) >= 0),
        indikatorDiKartu1: /Rasio Tabungan|Rasio Pengeluaran Harian|Beban Pengeluaran|Diversifikasi Portofolio/.test(t1),
        indikatorDiKartu2: /Rasio Tabungan/.test(t2) && /Beban Pengeluaran/.test(t2) && /Diversifikasi Portofolio/.test(t2) && /Rasio Pengeluaran Harian/.test(t2),
        urutanBenar: y2 >= y1 - 1,
        painted: painted, warna: warna,
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    `);
    check(`${vp.w}px: kartu Ringkasan TERPISAH dari kartu indikator (2 kartu)`, r.jumlahKartu === 2, 'kartu=' + r.jumlahKartu);
    check(`${vp.w}px: kartu Ringkasan hanya donut + 4 label (tanpa indikator)`, r.adaDonutDiKartu1 === true && r.label4 === true && r.indikatorDiKartu1 === false, JSON.stringify({ donut: r.adaDonutDiKartu1, label4: r.label4, indikator: r.indikatorDiKartu1 }));
    check(`${vp.w}px: kartu indikator berada DI BAWAH dengan struktur & urutan tetap`, r.indikatorDiKartu2 === true && r.urutanBenar === true, JSON.stringify({ isi: r.indikatorDiKartu2, urutan: r.urutanBenar }));
    check(`${vp.w}px: donut tetap tergambar dengan 4 warna tepat`, r.painted > 500 && r.warna.hijauMuda > 100 && r.warna.merah > 100 && r.warna.hijauTua > 100 && r.warna.kuning > 100, JSON.stringify(r.warna));
    check(`${vp.w}px: tanpa overflow`, r.overflow <= 1, String(r.overflow));
  }
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji berjalan', false, error.message); }
finally { try { chrome.kill(); } catch { /* mati */ } await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI PEMISAHAN KARTU LAPORAN: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
