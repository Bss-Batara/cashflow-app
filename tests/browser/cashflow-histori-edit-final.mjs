/** Uji FINAL: histori Pengeluaran & Pemasukan tampil + tombol Edit/Hapus BERFUNGSI. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9861;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-fe-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 150)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => {});
  const d = await evaluate(`
    const store = window.financeStore;
    store.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Belanja Lama', amount: 100000, category: 'Konsumsi', date: '2000-01-27', wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Transport Lama', amount: 50000, category: 'Transport', date: '2000-02-05', wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji Lama', amount: 100000, category: 'Gaji', date: '2000-01-27', wallet: 'Bank', note: '' }
    ]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset();
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 900));
    const ce = document.getElementById('expense-list-container');
    const expRows = ce.querySelectorAll('table.invest-table tbody tr').length;
    const expEdit = ce.querySelectorAll('button[data-tx-action="edit"]').length;
    const labelEdit = (ce.querySelector('button[data-tx-action="edit"]') || {}).textContent || '';
    ce.querySelector('button[data-tx-action="edit"]').click();
    await new Promise(r => setTimeout(r, 600));
    const modal = document.getElementById('tx-modal').classList.contains('active');
    const nominal = document.getElementById('tx-input-amount').value;
    const tanggal = document.getElementById('tx-input-date').value;
    document.getElementById('tx-input-amount').value = '175000';
    document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 1800));
    const e1 = store.getTransactions().filter(t => t.id === 'e1');
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 600));
    const expRowsAfter = ce.querySelectorAll('table.invest-table tbody tr').length;
    ce.querySelectorAll('button[data-tx-action="delete"]')[1].click();
    await new Promise(r => setTimeout(r, 1500));
    const totalSetelahHapus = store.getTransactions().length;
    window.app.navigateTo('income'); window.app.render();
    await new Promise(r => setTimeout(r, 900));
    const ci = document.getElementById('income-list-container');
    const incRows = ci.querySelectorAll('table.invest-table tbody tr').length;
    const incEdit = ci.querySelectorAll('button[data-tx-action="edit"]').length;
    return {
      expRows: expRows, expEdit: expEdit, labelEdit: labelEdit.trim(),
      modal: modal, nominal: nominal, tanggal: tanggal,
      e1: { jumlah: e1.length, nominal: e1[0] ? e1[0].amount : null, tanggal: e1[0] ? e1[0].date : '' },
      expRowsAfter: expRowsAfter, totalSetelahHapus: totalSetelahHapus,
      incRows: incRows, incEdit: incEdit,
      overflow: document.documentElement.scrollWidth - window.innerWidth
    };
  `);
  console.log('  data:', JSON.stringify(d).slice(0, 460));
  check('PENGELUARAN: histori tampil (2 baris) walau data di luar rentang', d.expRows === 2, String(d.expRows));
  check('PENGELUARAN: tombol Edit ada & berlabel "Edit"', d.expEdit === 2 && /Edit/.test(d.labelEdit), JSON.stringify({ n: d.expEdit, label: d.labelEdit }));
  check('PEMASUKAN: histori tampil + tombol Edit ada', d.incRows === 1 && d.incEdit === 1, JSON.stringify({ baris: d.incRows, edit: d.incEdit }));
  check('EDIT: modal terbuka dengan data baris (nominal 100000, tanggal 2000-01-27)', d.modal === true && d.nominal === '100000' && d.tanggal === '2000-01-27', JSON.stringify({ modal: d.modal, nominal: d.nominal, tanggal: d.tanggal }));
  check('EDIT: tersimpan di baris yang SAMA (1 baris, 175000, tanggal tetap)', d.e1.jumlah === 1 && Number(d.e1.nominal) === 175000 && d.e1.tanggal === '2000-01-27', JSON.stringify(d.e1));
  check('HAPUS: jumlah transaksi berkurang (3 -> 2)', d.totalSetelahHapus === 2, String(d.totalSetelahHapus));
  check('tanpa overflow & tanpa exception', d.overflow <= 1 && errors.length === 0, JSON.stringify({ overflow: d.overflow, err: errors.slice(0, 1) }));
} catch (error) { check('uji berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL UJI HISTORI+EDIT FINAL: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((r) => !r.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
