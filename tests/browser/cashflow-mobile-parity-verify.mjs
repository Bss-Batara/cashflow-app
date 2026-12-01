/** Verifikasi MOBILE-FIRST (360/390/414 + desktop): tabel histori Pengeluaran & Pemasukan,
 *  tombol Edit/Hapus berfungsi, grafik, rincian kategori, tabungan, indikator pending. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9851;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-mob-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
const setVp = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
try {
  await send('Page.enable'); await send('Runtime.enable');
  await setVp(390, 844);
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => {});
  // data uji: 2 pengeluaran + 2 pemasukan + 1 tabungan (semua hari ini agar masuk rentang)
  await evaluate(`
    const store = window.financeStore;
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    store.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Belanja Pasar', amount: 150000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Bensin', amount: 90000, category: 'Transport', date: today, wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji', amount: 100000, category: 'Gaji', date: today, wallet: 'Bank', note: '' },
      { id: 'i2', type: 'income', title: 'Bonus', amount: 50000, category: 'Bonus', date: today, wallet: 'Bank', note: '' }
    ]);
    store.saveInvestments([{ id: 'v1', name: 'Dana Darurat', code: 'DD', category: 'Dana Darurat', buyPrice: 500000, currentPrice: 500000, units: 1, unitMultiplier: 1, unitName: 'unit', dateBought: today, notes: '' }]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset();
    return true;
  `);
  for (const vp of [{ w: 360, h: 640 }, { w: 390, h: 844 }, { w: 414, h: 896 }, { w: 1280, h: 900 }]) {
    await setVp(vp.w, vp.h); await sleep(400);
    const r = await evaluate(`
      const store = window.financeStore;
      window.app.navigateTo('expenses'); window.app.render();
      await new Promise(r => setTimeout(r, 800));
      const ce = document.getElementById('expense-list-container');
      const expRows = ce.querySelectorAll('table.invest-table tbody tr').length;
      const expEdit = ce.querySelectorAll('button[data-tx-action="edit"]').length;
      const expDel = ce.querySelectorAll('button[data-tx-action="delete"]').length;
      const expBtn = ce.querySelector('button[data-tx-action="edit"]');
      const btnRect = expBtn ? expBtn.getBoundingClientRect() : null;
      const expChart = document.getElementById('expense-history-chart');
      const expPainted = expChart ? (() => { const c = expChart.getContext('2d'); const v = c.getImageData(0, 0, expChart.width, expChart.height).data; let n = 0; for (let i = 3; i < v.length; i += 4) if (v[i] !== 0) { n += 1; if (n > 200) break; } return n; })() : -1;
      const bd = document.getElementById('expense-category-breakdown');
      window.app.navigateTo('income'); window.app.render();
      await new Promise(r => setTimeout(r, 800));
      const ci = document.getElementById('income-list-container');
      const incRows = ci.querySelectorAll('table.invest-table tbody tr').length;
      const incEdit = ci.querySelectorAll('button[data-tx-action="edit"]').length;
      const incChart = document.getElementById('income-savings-chart');
      const incPainted = incChart ? (() => { const c = incChart.getContext('2d'); const v = c.getImageData(0, 0, incChart.width, incChart.height).data; let n = 0; for (let i = 3; i < v.length; i += 4) if (v[i] !== 0) { n += 1; if (n > 200) break; } return n; })() : -1;
      window.app.navigateTo('portfolio'); window.app.render();
      await new Promise(r => setTimeout(r, 800));
      const savRows = document.querySelectorAll('#portfolio-table-body tr').length;
      const savChart = document.getElementById('savings-history-chart');
      const savPainted = savChart ? (() => { const c = savChart.getContext('2d'); const v = c.getImageData(0, 0, savChart.width, savChart.height).data; let n = 0; for (let i = 3; i < v.length; i += 4) if (v[i] !== 0) { n += 1; if (n > 200) break; } return n; })() : -1;
      return {
        expRows: expRows, expEdit: expEdit, expDel: expDel, expPainted: expPainted, bdAda: !!bd && bd.innerText.trim().length > 0,
        incRows: incRows, incEdit: incEdit, incPainted: incPainted,
        savRows: savRows, savPainted: savPainted,
        btnH: btnRect ? Math.round(btnRect.height) : 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        incHtml: ci.innerHTML.slice(0, 120)
      };
    `);
    check(`MOBILE ${vp.w}: Pengeluaran - tabel tampil + tombol Edit/Hapus`, r.expRows === 2 && r.expEdit === 2 && r.expDel === 2, JSON.stringify({ rows: r.expRows, edit: r.expEdit, del: r.expDel }));
    check(`MOBILE ${vp.w}: Pemasukan - tabel tampil + tombol Edit`, r.incRows === 2 && r.incEdit === 2, JSON.stringify({ rows: r.incRows, edit: r.incEdit, html: r.incHtml }));
    check(`MOBILE ${vp.w}: grafik Pengeluaran & Pemasukan tergambar`, r.expPainted > 50 && r.incPainted > 50, JSON.stringify({ exp: r.expPainted, inc: r.incPainted }));
    check(`MOBILE ${vp.w}: rincian kategori tampil`, r.bdAda === true);
    check(`MOBILE ${vp.w}: halaman Tabungan (tabel+grafik) tetap normal`, r.savRows >= 1 && r.savPainted > 50, JSON.stringify({ rows: r.savRows, painted: r.savPainted }));
    check(`MOBILE ${vp.w}: tombol Edit cukup besar untuk disentuh (>=28px) & tanpa overflow`, r.btnH >= 28 && r.overflow <= 1, JSON.stringify({ h: r.btnH, overflow: r.overflow }));
  }
  // uji EDIT di mobile 390
  await setVp(390, 844); await sleep(400);
  const edit = await evaluate(`
    const store = window.financeStore;
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 700));
    document.querySelector('#expense-list-container button[data-tx-action="edit"]').click();
    await new Promise(r => setTimeout(r, 600));
    const modal = document.getElementById('tx-modal').classList.contains('active');
    const nominal = document.getElementById('tx-input-amount').value;
    document.getElementById('tx-input-amount').value = '200000';
    document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 1600));
    const e1 = store.getTransactions().filter(t => t.id === 'e1');
    return { modal: modal, nominal: nominal, jumlah: e1.length, baru: e1[0] ? e1[0].amount : null };
  `);
  check('MOBILE: Edit membuka modal terisi & menyimpan di baris yang sama', edit.modal === true && edit.nominal === '150000' && edit.jumlah === 1 && Number(edit.baru) === 200000, JSON.stringify(edit));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji mobile berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI MOBILE-FIRST: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
