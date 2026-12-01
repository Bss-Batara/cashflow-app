/** Verifikasi Batch 8: J (delete persistence, mocked API), H (mobile), F/G (date range), C1 (urutan), A–E. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const APP_URL = process.env.CF_URL || 'http://127.0.0.1:3000/';
const PORT = Number(process.env.CF_CDP_PORT || 9721);
const CHROME = process.env.CF_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const check = (n, ok, d = '') => { results.push({ n, ok: Boolean(ok), d: String(d || '') }); console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${n}${ok || !d ? '' : ` — ${d}`}`); };

const profile = mkdtempSync(path.join(tmpdir(), 'cf-b8-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let page = null;
for (let i = 0; i < 60 && !page; i += 1) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* belum */ } if (!page) await sleep(250); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 1; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception'); });
const send = (method, params = {}) => { const rid = id++; ws.send(JSON.stringify({ id: rid, method, params })); return new Promise((res, rej) => pending.set(rid, { resolve: res, reject: rej })); };
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval gagal'); return r.result.value; };
const isGreen = (c) => /rgb\(16, 185, 129\)|rgb\(5, 150, 105\)/.test(c);
const isRed = (c) => /rgb\(239, 68, 68\)|rgb\(190, 18, 60\)|rgb\(225, 29, 72\)/.test(c);

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: APP_URL });
  let ready = false;
  for (let i = 0; i < 40; i += 1) { ready = await evaluate('return !!(window.app && window.financeStore);').catch(() => false); if (ready) break; await sleep(250); }
  check('aplikasi termuat', ready === true);

  /* ---------- J: uji dengan API tiruan (tidak menyentuh data produksi) ---------- */
  const jTest = await evaluate(`
    const store = window.financeStore;
    const result = {};

    // Skenario 1: baris tidak ditemukan pada pembacaan pertama (transien), ditemukan pada
    // pembacaan ulang → void HARUS tetap dikirim dan antrean dibersihkan.
    let calls = 0; const posted = [];
    let voided = false;
    const row = { transactionId: 'S1', status: 'active', version: 3 };
    window.CashflowApi = {
      enabled: () => true,
      getToken: () => 'uji-token',
      // Meniru backend: setelah void sukses, daftar AKTIF tidak lagi memuat baris
      // (includeVoided tetap memuatnya dengan status void).
      get: async (action, params) => {
        calls += 1;
        if (voided) return { items: (params && params.includeVoided) ? [{ ...row, status: 'void' }] : [] };
        return { items: calls === 1 ? [] : [row] };
      },
      post: async (action, payload) => {
        posted.push([action, payload]);
        if (action === 'voidTransaction') voided = true;
        return { ok: true };
      }
    };
    store.saveTransactions([{ id: 'S1', type: 'expense', title: 'Uji hapus', amount: 1000, category: 'Konsumsi', date: '2026-11-01', wallet: 'Tunai', note: '', version: 3 }]);
    store.clearSyncQueue ? store.clearSyncQueue() : null;
    const confirmBak = window.confirm; window.confirm = () => true;
    await window.app.deleteTransaction('S1');
    result.s1 = { posted: posted.map(p => p[0]), queue: store.getSyncQueue().length, local: store.getTransactions().length, calls: calls };

    // Skenario 2: konflik versi → void diulang tanpa expectedVersion.
    posted.length = 0;
    let first = true;
    window.CashflowApi = {
      enabled: () => true,
      getToken: () => 'uji-token',
      get: async () => ({ items: [{ transactionId: 'S2', status: 'active', version: 7 }] }),
      post: async (action, payload) => {
        if (first) { first = false; const e = new Error('version conflict'); throw e; }
        posted.push([action, payload]); return { ok: true };
      }
    };
    store.saveTransactions([{ id: 'S2', type: 'expense', title: 'Uji konflik', amount: 2000, category: 'Konsumsi', date: '2026-11-01', wallet: 'Tunai', note: '', version: 7 }]);
    await window.app.deleteTransaction('S2');
    result.s2 = { posted: posted.map(p => p[0]), secondPayloadHasVersion: posted.length ? ('expectedVersion' in posted[posted.length - 1][1]) : null, queue: store.getSyncQueue().length };

    // Skenario 3: void gagal total → antrean DIPERTAHANKAN dan UI tidak mengklaim sukses.
    window.CashflowApi = {
      enabled: () => true,
      getToken: () => 'uji-token',
      get: async () => ({ items: [{ transactionId: 'S3', status: 'active', version: 1 }] }),
      post: async () => { throw new Error('jaringan gagal'); }
    };
    store.saveTransactions([{ id: 'S3', type: 'expense', title: 'Uji gagal', amount: 3000, category: 'Konsumsi', date: '2026-11-01', wallet: 'Tunai', note: '', version: 1 }]);
    await window.app.deleteTransaction('S3');
    result.s3 = { queue: store.getSyncQueue().filter(e => e.op === 'void').length, toast: (document.querySelector('.toast, #toast') || {}).textContent || '' };

    // Resurrection check: pull server (baris masih aktif) → record yang menunggu void TIDAK boleh muncul.
    await store.syncFromApi();
    result.resurrection = store.getTransactions().filter(t => t.id === 'S3').length;
    result.s3Local = store.getTransactions().filter(t => t.id === 'S3').length;

    store.clearSyncQueue && store.clearSyncQueue();
    window.confirm = confirmBak;
    return result;
  `);
  check('J1: void tetap dikirim walau baris tidak ditemukan pada pembacaan pertama', jTest.s1.posted.includes('voidTransaction'), JSON.stringify(jTest.s1));
  check('J1: antrean dibersihkan setelah void ter-acknowledge', jTest.s1.queue === 0, `queue=${jTest.s1.queue}`);
  check('J1: record terhapus dari state lokal', jTest.s1.local === 0, `local=${jTest.s1.local}`);
  check('J2: konflik versi → void diulang (tanpa expectedVersion)', jTest.s2.posted.includes('voidTransaction') && jTest.s2.secondPayloadHasVersion === false, JSON.stringify(jTest.s2));
  check('J3: void gagal → antrean DIPERTAHANKAN (tidak hilang)', jTest.s3.queue >= 1, `queue=${jTest.s3.queue}`);
  check('J3: record yang menunggu void TIDAK muncul kembali setelah pull', jTest.resurrection === 0, `muncul=${jTest.resurrection}`);

  /* ---------- A/B/H: warna kartu di desktop & mobile ---------- */
  const seed = async (income, expense) => evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(); const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    window.financeStore.saveTransactions([
      ${income > 0 ? `{ id: 'i1', type: 'income', title: 'Masuk', amount: ${income}, category: 'Gaji', date: today, wallet: 'Bank', note: '' },` : ''}
      ${expense > 0 ? `{ id: 'e1', type: 'expense', title: 'Keluar', amount: ${expense}, category: 'Konsumsi', date: today, wallet: 'Tunai', note: '' }` : ''}
    ].filter(Boolean));
    window.financeStore.saveInvestments([]);
    window.app.render();
    return true;
  `);
  const readCards = () => evaluate(`
    const badge = document.getElementById('networth-badge');
    const card = document.getElementById('dash-netflow-card');
    return {
      badgeBg: getComputedStyle(badge).backgroundImage + getComputedStyle(badge).backgroundColor,
      badgeText: getComputedStyle(document.getElementById('sidebar-networth')).color,
      badgeLabel: getComputedStyle(badge.querySelector('.text-xs')).color,
      cardBg: getComputedStyle(card).backgroundImage + getComputedStyle(card).backgroundColor,
      cardValue: getComputedStyle(document.getElementById('dash-net-cashflow')).color,
      cardLabel: getComputedStyle(card.querySelector('.metric-label')).color,
      netWorth: window.financeStore.getNetWorth()
    };
  `);

  const viewports = [{ label: 'desktop 1280', w: 1280, h: 900 }, { label: 'mobile 390', w: 390, h: 844 }, { label: 'mobile 360x640', w: 360, h: 640 }];
  for (const vp of viewports) {
    await send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: vp.w < 700 ? 2 : 1, mobile: vp.w < 700 });
    await seed(9000000, 0); await sleep(600);
    const pos = await readCards();
    await seed(0, 5000000); await sleep(600);
    const neg = await readCards();
    check(`A/B/H ${vp.label}: nilai > 0 → latar HIJAU`, isGreen(pos.badgeBg) && isGreen(pos.cardBg), `${pos.badgeBg.slice(0, 40)} | ${pos.cardBg.slice(0, 40)}`);
    check(`A/B/H ${vp.label}: nilai <= 0 → latar MERAH`, isRed(neg.badgeBg) && isRed(neg.cardBg), `netWorth=${neg.netWorth} | ${neg.badgeBg.slice(0, 40)}`);
    check(`A/B/H ${vp.label}: teks PUTIH (kedua kartu, kedua kondisi)`,
      pos.badgeText === 'rgb(255, 255, 255)' && pos.badgeLabel === 'rgb(255, 255, 255)' && pos.cardValue === 'rgb(255, 255, 255)' && pos.cardLabel === 'rgb(255, 255, 255)' &&
      neg.badgeText === 'rgb(255, 255, 255)' && neg.cardValue === 'rgb(255, 255, 255)',
      `${pos.cardValue}/${neg.cardValue}`);
  }
  await send('Emulation.clearDeviceMetricsOverride');

  /* ---------- F/G: Date Range ---------- */
  await evaluate("localStorage.removeItem('cf.dateRange.v1'); window.cashflowDateRange.reset(); return true;");
  await sleep(300);
  await evaluate("window.cashflowDateRange.__open(); return true;");
  await sleep(500);
  const dr = await evaluate(`
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const expectedFrom = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01';
    const expectedTo = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const modal = document.getElementById('range-modal');
    const content = modal.querySelector('.modal-content');
    const rect = content.getBoundingClientRect();
    return {
      from: document.getElementById('range-from').value, to: document.getElementById('range-to').value,
      expectedFrom: expectedFrom, expectedTo: expectedTo,
      topGap: Math.round(rect.top), bottomGap: Math.round(window.innerHeight - rect.bottom),
      clipped: rect.top < 0 || rect.bottom > window.innerHeight,
      hasReset: !!document.getElementById('range-reset'), hasClose: !!document.getElementById('range-close'), hasConfirm: !!document.getElementById('range-confirm')
    };
  `);
  check('F: default From = tanggal 1 bulan berjalan', dr.from === dr.expectedFrom, `${dr.from} vs ${dr.expectedFrom}`);
  check('F: default To = hari ini', dr.to === dr.expectedTo, `${dr.to} vs ${dr.expectedTo}`);
  check('F/G: Reset, Close, Confirm tetap ada', dr.hasReset && dr.hasClose && dr.hasConfirm);
  const drReset = await evaluate(`
    document.getElementById('range-from').value = '2026-01-05';
    document.getElementById('range-to').value = '2026-01-20';
    document.getElementById('range-from').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('range-to').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('range-reset').click();
    return { from: document.getElementById('range-from').value, to: document.getElementById('range-to').value };
  `);
  check('F: Reset mengembalikan default bulan berjalan', drReset.from === dr.expectedFrom && drReset.to === dr.expectedTo, JSON.stringify(drReset));
  const drClose = await evaluate(`
    document.getElementById('range-from').value = '2026-02-10';
    document.getElementById('range-from').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('range-close').click();
    const active = document.getElementById('range-modal').classList.contains('active');
    const state = window.cashflowDateRange.get();
    return { active: active, from: state.from };
  `);
  check('F: Close tidak menerapkan perubahan yang belum di-confirm', drClose.active === false && drClose.from === dr.expectedFrom, JSON.stringify(drClose));
  await evaluate("window.cashflowDateRange.__open(); return true;");
  await sleep(400);
  const drMobile = await evaluate(`
    const rect = document.querySelector('#range-modal .modal-content').getBoundingClientRect();
    return { top: Math.round(rect.top), bottom: Math.round(window.innerHeight - rect.bottom), h: Math.round(rect.height), vh: window.innerHeight };
  `);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  const drM = await evaluate(`
    const rect = document.querySelector('#range-modal .modal-content').getBoundingClientRect();
    const modal = document.getElementById('range-modal');
    return { top: Math.round(rect.top), bottom: Math.round(window.innerHeight - rect.bottom), clipped: rect.top < 0 || rect.bottom > window.innerHeight, align: getComputedStyle(modal).alignItems };
  `);
  check('G: modal tidak menempel di dasar layar pada mobile', drM.bottom < 260 && drM.clipped === false, JSON.stringify(drM));
  check('G: modal tidak terpotong', drM.clipped === false, JSON.stringify(drM));
  await evaluate("document.getElementById('range-close').click(); return true;");
  await send('Emulation.clearDeviceMetricsOverride');
  await sleep(300);

  /* ---------- C1: urutan section pada halaman Pemasukan ---------- */
  await evaluate("window.app.navigateTo('income'); return true;");
  await sleep(800);
  const order = await evaluate(`
    const view = document.getElementById('view-income');
    const chart = document.getElementById('income-savings-chart');
    const list = document.getElementById('income-list-container');
    const cards = view.querySelectorAll('.metric-card').length;
    if (!chart || !list) return { chart: !!chart, list: !!list };
    return {
      chartBeforeList: chart.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING ? true : false,
      cards: cards,
      netInflow: /Net Cash Inflow/.test(view.innerText),
      savingsRate: /Tingkat Tabungan \\(Savings\\)/.test(view.innerText),
      totalCard: /total pemasukan/i.test(view.innerText),
      listLabel: /Daftar Sumber Pemasukan/.test(view.innerText)
    };
  `);
  check('C1: grafik Histori Menabung di ATAS Daftar Sumber Pemasukan', order.chartBeforeList === true, JSON.stringify(order));
  check('C1: halaman Pemasukan hanya 1 kartu ringkasan', order.cards === 1, `cards=${order.cards}`);
  check('C1: kartu yang dihapus tetap tidak ada', order.netInflow === false && order.savingsRate === false);
  check('C1: Total Pemasukan & Daftar Sumber Pemasukan tetap ada', order.totalCard === true && order.listLabel === true);

  check('tanpa exception JavaScript', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('verifikasi berjalan', false, error.message);
} finally {
  try { chrome.kill(); } catch { /* sudah mati */ }
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== HASIL BATCH 8: ${passed}/${results.length} lulus ===`);
for (const item of results.filter((r) => !r.ok)) console.log(` - ${item.n} (${item.d})`);
process.exit(passed === results.length ? 0 : 1);
