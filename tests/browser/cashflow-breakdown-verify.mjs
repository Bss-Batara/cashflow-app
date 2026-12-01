/** Uji RINCIAN kategori di bawah grafik (Pengeluaran & Pemasukan) dengan data nyata. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const PORT = 9931;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };
const profile = mkdtempSync(path.join(tmpdir(), 'cf-cb-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pend = new Map(); const errors = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description || '').slice(0, 160)); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { if (pend.has(rid)) { pend.delete(rid); rej(new Error('timeout ' + method)); } }, 20000); pend.set(rid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } }); }); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await sleep(3000);
  const data = await evaluate(`
    const store = window.financeStore;
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    // 2 kategori pengeluaran + 2 sumber pemasukan, nominal BERBEDA (termasuk di luar rentang)
    store.saveTransactions([
      { id: 'e1', type: 'expense', title: 'Makan', amount: 300000, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' },
      { id: 'e2', type: 'expense', title: 'Transport', amount: 100000, category: 'Transport', date: today, wallet: 'Tunai', note: '' },
      { id: 'e3', type: 'expense', title: 'Lama', amount: 50000, category: 'Konsumsi', date: '2000-01-27', wallet: 'Tunai', note: '' },
      { id: 'i1', type: 'income', title: 'Gaji', amount: 900000, category: 'Gaji', date: today, wallet: 'Bank', note: '' },
      { id: 'i2', type: 'income', title: 'Bonus', amount: 100000, category: 'Bonus', date: today, wallet: 'Bank', note: '' }
    ]);
    if (store.clearSyncQueue) store.clearSyncQueue();
    localStorage.removeItem('cf.dateRange.v1');
    window.cashflowDateRange.reset();
    window.app.navigateTo('expenses'); window.app.render();
    await new Promise(r => setTimeout(r, 800));
    const bd = document.getElementById('expense-category-breakdown');
    const exp = { ada: !!bd, teks: bd ? bd.innerText.replace(/\s+/g, ' ').trim() : '', baris: bd ? bd.querySelectorAll('.cb-row').length : 0 };
    window.app.navigateTo('income'); window.app.render();
    await new Promise(r => setTimeout(r, 800));
    const bi = document.getElementById('income-category-breakdown');
    const inc = { ada: !!bi, teks: bi ? bi.innerText.replace(/\s+/g, ' ').trim() : '', baris: bi ? bi.querySelectorAll('.cb-row').length : 0 };
    // berada di bawah grafik?
    const cvs = document.getElementById('expense-history-chart');
    const dibawah = cvs && bd ? (cvs.compareDocumentPosition(bd.closest('.card') || bd) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 : false;
    // responsif
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    return { exp: exp, inc: inc, dibawah: dibawah, overflow: overflow };
  `);
  console.log('  data:', JSON.stringify(data).slice(0, 400));
  check('PENGELUARAN: wadah rincian ada & terisi', data.exp.ada === true && data.exp.baris >= 2, JSON.stringify(data.exp).slice(0, 160));
  check('PENGELUARAN: nominal & persentase kategori benar (Konsumsi 300rb, Transport 100rb)', data.exp.teks.includes('Rp 300.000') && data.exp.teks.includes('Rp 100.000') && data.exp.teks.includes('%'), data.exp.teks.slice(0, 120));
  check('PEMASUKAN: wadah rincian ada & terisi', data.inc.ada === true && data.inc.baris >= 2, JSON.stringify(data.inc).slice(0, 160));
  check('PEMASUKAN: sumber & nominal benar (Gaji 900rb, Bonus 100rb)', data.inc.teks.includes('Rp 900.000') && data.inc.teks.includes('Rp 100.000'), data.inc.teks.slice(0, 120));
  check('RINCIAN berada DI BAWAH grafik', data.dibawah === true, String(data.dibawah));
  check('tanpa overflow horizontal', data.overflow <= 1, String(data.overflow));
  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) { check('uji rincian berjalan', false, error.message); }
finally { try { chrome.kill(); } catch {} await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL UJI RINCIAN KATEGORI: ${passed}/${results.length} lulus ===`);
for (const it of results.filter((r) => !r.ok)) console.log(` - ${it.n} (${it.d})`);
process.exit(passed === results.length ? 0 : 1);
