/** Verifikasi 5 revisi: Home tanpa aksi, Expense (judul/breakdown/sources list/tanpa teks rentang),
 *  Income tanpa teks rentang, Tabungan tombol rapi, Laporan grafik batang. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9821;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-rev5-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => { }); if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 140)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  await evaluate('window.alert = function () {}; window.confirm = function () { return true; }; return true;').catch(() => { });
  await evaluate(`
    const store = window.financeStore;
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    store.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Belanja Pasar', amount: 150000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Bensin', amount: 90000, category: 'Transport', date: today, wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji', amount: 1000000, category: 'Gaji', date: today, wallet: 'Bank', note: '' }
    ]);
    store.saveInvestments([{ id: 'v1', name: 'Dana Darurat', code: 'DD', category: 'Dana Darurat', buyPrice: 500000, currentPrice: 500000, units: 1, unitMultiplier: 1, unitName: 'unit', dateBought: today, notes: '' }]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset();
    return true;
  `);
  const r = await evaluate(`
    const out = {};
    // 1) HOME: aktivitas transaksi terbaru tanpa tombol aksi
    window.app.navigateTo('dashboard'); window.app.render();
    await new Promise(r => setTimeout(r, 900));
    const home = document.getElementById('dash-recent-tx-list');
    out.homeButtons = home ? home.querySelectorAll('button').length : -1;
    out.homeAdaAksi = home ? /Edit|Hapus/.test(home.innerText) : null;
    // 2) EXPENSE
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 1000));
    const ve = document.getElementById('view-expenses');
    out.expJudul = /Histori Pengeluaran/.test(ve.innerText);
    out.expBreakdown = /Rincian Sumber Pengeluaran/.test(ve.innerText);
    out.expSources = !/Expense Sources List/.test(ve.innerText) && /Daftar Pengeluaran/.test(ve.innerText);
    out.expSumberBaris = document.querySelectorAll('#expense-list-container table.invest-table tbody tr').length;
    out.expToggleAda = false; out.expDaftarTersembunyi = true;
    out.expAdaTeksRentang = /tidak ada transaksi pada Rentang Data aktif|di luar Rentang Data aktif/i.test(document.body.innerText);
    out.expTabelBaris = document.querySelectorAll('#expense-list-container table.invest-table tbody tr').length;
    out.expTombolEdit = document.querySelectorAll('#expense-list-container button[data-tx-action="edit"]').length;
    // toggle dropdown
    /* tidak ada lagi Expense Sources List */
    // 3) INCOME tanpa teks rentang
    window.app.navigateTo('income'); window.app.render();
    await new Promise(r => setTimeout(r, 800));
    out.incAdaTeksRentang = /tidak ada transaksi pada Rentang Data aktif|di luar Rentang Data aktif/i.test(document.body.innerText);
    // 4) SAVINGS tombol rapi
    window.app.navigateTo('portfolio'); window.app.render();
    await new Promise(r => setTimeout(r, 900));
    const tb = document.getElementById('portfolio-table-body');
    const tombol = tb ? [...tb.querySelectorAll('button')] : [];
    out.savTombol = tombol.length;
    out.savLabel = tombol.map(b => b.textContent.trim()).join('|');
    out.savTumpangTindih = (function () {
      for (let i = 0; i < tombol.length; i += 1) for (let j = i + 1; j < tombol.length; j += 1) {
        if (tombol[i].closest('tr') !== tombol[j].closest('tr')) continue;
        const a = tombol[i].getBoundingClientRect(); const b = tombol[j].getBoundingClientRect();
        if (!(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1)) return true;
      }
      return false;
    })();
    // 5) REPORTS grafik batang
    window.app.navigateTo('reports'); window.app.render();
    await new Promise(r => setTimeout(r, 1000));
    out.repBarAda = !!document.getElementById('largest-expense-bars');
    out.repBarBaris = document.querySelectorAll('#largest-expense-bars .cb-row').length;
    out.repTeks = (document.getElementById('largest-expense-bars') || {}).innerText || '';
    return out;
  `);
  console.log('  data:', JSON.stringify(r).slice(0, 520));
  check('1) HOME: aktivitas transaksi terbaru TANPA tombol Edit/Hapus', r.homeButtons === 0 && r.homeAdaAksi === false, JSON.stringify({ btn: r.homeButtons, aksi: r.homeAdaAksi }));
  check('2a) EXPENSE: judul grafik "Histori Pengeluaran"', r.expJudul === true, String(r.expJudul));
  check('2b) EXPENSE: judul "Rincian Sumber Pengeluaran"', r.expBreakdown === true, String(r.expBreakdown));
  check('2c) EXPENSE: TANPA "Expense Sources List" dan memakai struktur Pemasukan ("Daftar Pengeluaran")', r.expSources === true && r.expTabelBaris === 2, JSON.stringify({ tanpaSources: r.expSources, barisTabel: r.expTabelBaris }));
  check('2d) EXPENSE: tabel + tombol Edit tetap berfungsi', r.expTabelBaris === 2 && r.expTombolEdit === 2, JSON.stringify({ baris: r.expTabelBaris, edit: r.expTombolEdit }));
  check('3) EXPENSE & INCOME: teks pemberitahuan rentang HILANG', r.expAdaTeksRentang === false && r.incAdaTeksRentang === false, JSON.stringify({ exp: r.expAdaTeksRentang, inc: r.incAdaTeksRentang }));
  check('4) TABUNGAN: tombol berlabel & tidak tumpang tindih', r.savTombol >= 2 && /Edit/.test(r.savLabel) && /Hapus/.test(r.savLabel) && r.savTumpangTindih === false, JSON.stringify({ n: r.savTombol, label: r.savLabel, tumpang: r.savTumpangTindih }));
  check('5) LAPORAN: grafik batang kategori terbesar tampil', r.repBarAda === true && r.repBarBaris >= 1 && /%/.test(r.repTeks), JSON.stringify({ baris: r.repBarBaris, teks: r.repTeks.slice(0, 80) }));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji revisi berjalan', false, error.message); }
finally { try { chrome.kill(); } catch { /* sudah mati */ } await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch { /* terkunci */ } }
const passed = results.filter((x) => x.ok).length;
console.log(`\n=== HASIL UJI 5 REVISI: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((x) => !x.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
