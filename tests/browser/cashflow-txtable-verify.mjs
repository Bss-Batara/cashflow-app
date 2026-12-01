/** Uji: Pengeluaran & Pemasukan memakai pola Tabungan (total + grafik + TABEL + edit/hapus). */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9891;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-tt-'));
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
    const pad = (n) => String(n).padStart(2, '0');
    const x = new Date(); const today = x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
    store.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Makan Siang', amount: 300000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Bensin', amount: 100000, category: 'Transport', date: today, wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji Bulanan', amount: 900000, category: 'Gaji', date: today, wallet: 'Bank', note: '' }
    ]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset();
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 800));
    const ce = document.getElementById('expense-list-container');
    const expRows = ce.querySelectorAll('table.invest-table tbody tr').length;
    const expHead = [...ce.querySelectorAll('table.invest-table thead th')].map(t => t.textContent.trim()).join('|');
    const expButtons = ce.querySelectorAll('button').length;
    window.app.navigateTo('income'); window.app.render();
    await new Promise(r => setTimeout(r, 800));
    const ci = document.getElementById('income-list-container');
    const incRows = ci.querySelectorAll('table.invest-table tbody tr').length;
    const incHead = [...ci.querySelectorAll('table.invest-table thead th')].map(t => t.textContent.trim()).join('|');
    const incButtons = ci.querySelectorAll('button').length;
    // uji EDIT pada baris pengeluaran pertama
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 500));
    document.querySelector('#expense-list-container button[title="Edit transaksi"]').click();
    await new Promise(r => setTimeout(r, 500));
    const modalAktif = document.getElementById('tx-modal').classList.contains('active');
    const isiNominal = document.getElementById('tx-input-amount').value;
    const isiTanggal = document.getElementById('tx-input-date').value;
    // simpan perubahan nominal
    document.getElementById('tx-input-amount').value = '350000';
    document.getElementById('tx-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 1800));
    const sesudah = store.getTransactions();
    const barisMakan = sesudah.filter(t => t.title === 'Makan Siang');
    // uji HAPUS satu baris
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 500));
    const tombolHapus = document.querySelectorAll('#expense-list-container button[title="Hapus transaksi"]');
    tombolHapus[tombolHapus.length - 1].click();
    await new Promise(r => setTimeout(r, 1500));
    return {
      expRows: expRows, expHead: expHead, expButtons: expButtons,
      incRows: incRows, incHead: incHead, incButtons: incButtons,
      modalAktif: modalAktif, isiNominal: isiNominal, isiTanggal: isiTanggal,
      setelahEdit: { jumlah: barisMakan.length, nominal: barisMakan[0] ? barisMakan[0].amount : null, tanggal: barisMakan[0] ? barisMakan[0].date : '' },
      setelahHapus: store.getTransactions().length,
      overflow: document.documentElement.scrollWidth - window.innerWidth
    };
  `);
  console.log('  data:', JSON.stringify(d).slice(0, 460));
  check('PENGELUARAN: daftar berbentuk TABEL dengan kolom seperti Tabungan', d.expRows === 2 && d.expHead.includes('Judul') && d.expHead.includes('Kategori') && d.expHead.includes('Nominal') && d.expHead.includes('Aksi'), d.expHead);
  check('PENGELUARAN: setiap baris punya aksi Edit & Hapus', d.expButtons >= 4, String(d.expButtons));
  check('PEMASUKAN: daftar berbentuk TABEL dengan kolom lengkap', d.incRows === 1 && d.incHead.includes('Nominal') && d.incHead.includes('Aksi'), d.incHead);
  check('PEMASUKAN: setiap baris punya aksi Edit & Hapus', d.incButtons >= 2, String(d.incButtons));
  check('EDIT: tombol Edit membuka modal terisi data baris (tanggal asli dipertahankan)', d.modalAktif === true && d.isiNominal === '300000' && /^\d{4}-\d{2}-\d{2}$/.test(d.isiTanggal), JSON.stringify({ modal: d.modalAktif, nominal: d.isiNominal, tanggal: d.isiTanggal }));
  check('EDIT: perubahan tersimpan pada BARIS YANG SAMA (tidak menambah baris)', d.setelahEdit.jumlah === 1 && Number(d.setelahEdit.nominal) === 350000 && d.setelahEdit.tanggal === d.isiTanggal, JSON.stringify(d.setelahEdit));
  check('HAPUS: satu baris terhapus (jumlah berkurang)', d.setelahHapus === 2, String(d.setelahHapus));
  check('tanpa overflow horizontal', d.overflow <= 1, String(d.overflow));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji tabel transaksi berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL UJI TABEL TRANSAKSI: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((r) => !r.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
