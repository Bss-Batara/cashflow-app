/**
 * FinFlow - Application Controller & User Interface Logic
 */

const EXPENSE_CATEGORIES = [
  'Makanan & Minuman',
  'Transportasi & Bensin',
  'Kebutuhan Harian & Dapur',
  'Tagihan, Listrik & WiFi',
  'Belanja Pribadi & Fashion',
  'Hiburan, Hobi & Liburan',
  'Kesehatan & Medis',
  'Pendidikan & Kursus',
  'Keluarga, Anak & Orang Tua',
  'Sedekah, Zakat & Sosial',
  'Cicilan & Finansial',
  'Lain-lain'
];

const INCOME_CATEGORIES = [
  'Gaji Pokok',
  'Freelance & Side Job',
  'Hasil Usaha / Bisnis',
  'Dividen & Return Investasi',
  'Bonus, Komisi & THR',
  'Penjualan Aset / Barang',
  'Hadiah & Uang Masuk Lain'
];

const CATEGORY_COLORS = {
  'Makanan & Minuman': '#e11d48',
  'Transportasi & Bensin': '#0284c7',
  'Kebutuhan Harian & Dapur': '#be123c',
  'Tagihan, Listrik & WiFi': '#9f1239',
  'Belanja Pribadi & Fashion': '#d97706',
  'Hiburan, Hobi & Liburan': '#f43f5e',
  'Kesehatan & Medis': '#0d9488',
  'Pendidikan & Kursus': '#059669',
  'Keluarga, Anak & Orang Tua': '#7e22ce',
  'Sedekah, Zakat & Sosial': '#10b981',
  'Cicilan & Finansial': '#ea580c',
  'Lain-lain': '#64748b',

  // Income
  'Gaji Pokok': '#059669',
  'Freelance & Side Job': '#0284c7',
  'Hasil Usaha / Bisnis': '#be123c',
  'Dividen & Return Investasi': '#d97706',
  'Bonus, Komisi & THR': '#f43f5e',
  'Penjualan Aset / Barang': '#7e22ce',
  'Hadiah & Uang Masuk Lain': '#10b981',

  // Investments (Rp 100.000 Red & Banknote Accents)
  'Dana Darurat': '#0284c7',
  'Saham': '#be123c',
  'Reksadana': '#e11d48',
  'Emas': '#d97706',
  'Kripto': '#7e22ce',
  'Obligasi': '#059669'
};

/** Escape teks sebelum masuk ke innerHTML (anti DOM XSS). */
function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

class FinApp {
  constructor() {
    window.app = this;
    this.currentView = 'dashboard';
    const today = new Date();
    this.dashYear = today.getFullYear();
    this.dashMonth = today.getMonth();
    this.expenseFilter = 'today';
    this.expenseCategory = 'all';
    this.expenseSearchQuery = '';
    this.portfolioCategory = 'all';

    try {
      this.init();
    } catch (err) {
      console.error('FinApp initialization error:', err);
    }
  }

  init() {
    this.setupEventListeners();
    this.populateCategoryOptions('expense');
    this.populateSettingsForm();
    this.render();
    this.checkNetworkInfo();
    this.updateFab(this.currentView || 'dashboard');
    this.initDashboardPeriod();

    // Subscribe to data changes
    window.financeStore.subscribe(() => {
      this.render();
    });

    // Selaraskan antar perangkat: tarik data Spreadsheet berkala dan saat tab aktif.
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (!window.cashflowAuth || !window.cashflowAuth.isAuthenticated()) return;
      this.syncFromSpreadsheet({ silent: true });
    };
    window.addEventListener('online', () => {
      this.updateSyncStatus();
      this.processSyncQueue();
    });
    window.addEventListener('offline', () => this.updateSyncStatus());

    window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);

    // Kirim antrean yang tertinggal saat aplikasi dibuka.
    this.updateSyncStatus();
    if (navigator.onLine) this.processSyncQueue();
    window.addEventListener('focus', refresh);

    // Resize event for charts
    window.addEventListener('resize', () => {
      this.renderCharts();
    });
  }

  checkNetworkInfo() {
    fetch('/api/network-info')
      .then(res => res.json())
      .then(data => {
        if (data && data.localIPs && data.localIPs.length > 0) {
          const banner = document.getElementById('mobile-sync-banner');
          const linkEl = document.getElementById('mobile-sync-link');
          if (banner && linkEl) {
            const url = `http://${data.localIPs[0]}:${data.port || 3000}`;
            linkEl.textContent = url;
            linkEl.href = url;
            banner.style.display = 'flex';
          }
        }
      })
      .catch(() => {
        // running offline via file://, silently ignore
      });
  }

  copyMobileLink() {
    const linkEl = document.getElementById('mobile-sync-link');
    if (linkEl && linkEl.textContent) {
      navigator.clipboard.writeText(linkEl.textContent).then(() => {
        this.showToast('Alamat URL HP disalin!');
      }).catch(() => {
        prompt('Salin alamat URL ini untuk dibuka di HP:', linkEl.textContent);
      });
    }
  }

  updateAmountPreview(val) {
    const preview = document.getElementById('tx-amount-preview');
    if (!preview) return;
    const num = parseFloat(val);
    if (!isNaN(num) && num > 0) {
      preview.style.display = 'block';
      preview.textContent = `Terbaca: ${window.formatIDR(num)}`;
    } else {
      preview.style.display = 'none';
    }
  }

  updateInvestPreview() {
    // Satu input Rp Nabung = satu nilai aset, jadi tidak ada lagi
    // perhitungan unit/lot/gram.
    const preview = document.getElementById('invest-capital-preview');
    if (preview) preview.style.display = 'none';
  }

  setupEventListeners() {
    // Navigation Desktop
    document.querySelectorAll('.sidebar .nav-item').forEach(item => {
      item.addEventListener('click', () => {
        const view = item.getAttribute('data-view');
        this.navigateTo(view);
      });
    });

    // Navigation Mobile
    document.querySelectorAll('.mobile-nav-item').forEach(item => {
      item.addEventListener('click', () => {
        const view = item.getAttribute('data-view');
        this.navigateTo(view);
      });
    });

    // Tombol Rentang Data pada Ringkasan membuka modal kalender yang sama
    // (default: tanggal 1 bulan berjalan → hari ini).
    document.getElementById('dash-range-open')?.addEventListener('click', () => {
      if (globalThis.cashflowDateRange && typeof globalThis.cashflowDateRange.__open === 'function') {
        globalThis.cashflowDateRange.__open();
      }
    });
  }

  navigateTo(viewName) {
    this.currentView = viewName;

    // Update active nav items
    document.querySelectorAll('.nav-item').forEach(el => {
      el.classList.toggle('active', el.getAttribute('data-view') === viewName);
    });
    document.querySelectorAll('.mobile-nav-item').forEach(el => {
      el.classList.toggle('active', el.getAttribute('data-view') === viewName);
    });

    // Update panels
    document.querySelectorAll('.view-panel').forEach(panel => {
      panel.classList.remove('active');
    });
    const activePanel = document.getElementById(`view-${viewName}`);
    if (activePanel) {
      activePanel.classList.add('active');
    }

    // Update Header Titles
    const titles = {
      dashboard: { title: 'Ringkasan Keuangan', desc: 'Pantau Cash Flow, Pengeluaran Harian, dan Pertumbuhan Tabungan' },
      expenses: { title: 'Pengeluaran', desc: 'Jaga Pengeluaran dan Capai Target Tabungan' },
      income: { title: 'Pemasukan', desc: 'Tingkatkan Pendapatan dan Bangun Impian' },
      portfolio: { title: 'Tabungan', desc: 'Langkah Kecil Menabung dan Hasil Besar di Masa Depan' },
      reports: { title: 'Analisis & Laporan', desc: 'Evaluasi Kebiasaan Finansial dan Diversifikasi Kekayaan' },
      settings: { title: 'Pengaturan & Ekspor Data', desc: 'Kelola Batas Anggaran Belanja Harian, Ekspor ke Excel, dan Ganti Kata Sandi' }
    };

    if (titles[viewName]) {
      const desktopTitle = document.getElementById('desktop-page-title');
      const desktopDesc = document.getElementById('desktop-page-desc');
      const mobileSub = document.getElementById('mobile-header-subtitle');
      if (desktopTitle) desktopTitle.textContent = titles[viewName].title;
      if (desktopDesc) desktopDesc.textContent = titles[viewName].desc;
      if (mobileSub) mobileSub.textContent = titles[viewName].title;
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
    this.updateFab(viewName);
    this.render();
    setTimeout(() => {
      this.renderCharts();
    }, 60);
  }

  render() {
    this.renderNetWorth();
    this.renderDashboard();
    this.renderExpenses();
    this.renderIncome();
    this.renderPendingSyncIndicator();
    this.renderExpenseHistory();
    this.renderCategoryBreakdown_('expense-history-chart', 'expense-category-breakdown', 'expense', 'Rincian Sumber Pengeluaran');
    this.renderPortfolio();
    this.renderSavingsHistory();
    this.renderIncomeHistory_();
    this.renderCategoryBreakdown_('income-savings-chart', 'income-category-breakdown', 'income', 'Rincian Sumber Pemasukan');
    this.renderReports();
    this.renderCharts();
  }

  // --- Net Worth ---
  renderNetWorth() {
    const netWorth = window.financeStore.getNetWorth();
    const positive = Number(netWorth) > 0;

    const el = document.getElementById('sidebar-networth');
    const badge = document.getElementById('networth-badge');
    if (el) el.textContent = window.formatIDR(netWorth);
    if (badge) {
      badge.classList.toggle('is-positive', positive);
      badge.classList.toggle('is-negative', !positive);
    }

    // Kartu kekayaan bersih khusus mobile (halaman Tabungan) — logika warna sama.
    const mobileValue = document.getElementById('mobile-networth');
    const mobileCard = document.getElementById('mobile-networth-card');
    if (mobileValue) mobileValue.textContent = window.formatIDR(netWorth);
    if (mobileCard) {
      mobileCard.classList.toggle('is-positive', positive);
      mobileCard.classList.toggle('is-negative', !positive);
    }
  }

  // --- Dashboard View ---
  handleFabClick() {
    const view = this.currentView || 'dashboard';
    if (view === 'expenses') return this.openTxModal('expense');
    if (view === 'income') return this.openTxModal('income');
    if (view === 'portfolio') return this.openInvestModal();
    return null;
  }

  updateFab(view) {
    const button = document.getElementById('fab-btn');
    const icon = document.getElementById('fab-icon');
    if (!button) return;

    const arrowUp = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
    const arrowDown = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>';
    const plus = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';

    button.classList.remove('is-expense', 'is-income', 'is-invest');

    if (view === 'expenses') {
      button.hidden = false;
      button.classList.add('is-expense');
      button.title = 'Catat pengeluaran (Rp Keluar)';
      button.setAttribute('aria-label', 'Catat pengeluaran');
      if (icon) icon.innerHTML = arrowUp;
      return;
    }
    if (view === 'income') {
      button.hidden = false;
      button.classList.add('is-income');
      button.title = 'Catat pemasukan (Rp Masuk)';
      button.setAttribute('aria-label', 'Catat pemasukan');
      if (icon) icon.innerHTML = arrowDown;
      return;
    }
    if (view === 'portfolio') {
      button.hidden = false;
      button.classList.add('is-invest');
      button.title = 'Tambah aset (Rp Nabung)';
      button.setAttribute('aria-label', 'Tambah aset investasi');
      if (icon) icon.innerHTML = plus;
      return;
    }

    button.hidden = true;
  }

  updateMonthLabels() {
    const names = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    // Label bulan tanpa tanda kurung (revisi BOS: "(November)" -> "November").
    const label = names[this.dashMonth] || '';

    const rangeLabel = (globalThis.cashflowDateRange && typeof globalThis.cashflowDateRange.label === 'function')
      ? globalThis.cashflowDateRange.label()
      : label;
    ['dash-month-income', 'dash-month-expense', 'dash-month-net', 'dash-month-portfolio']
      .forEach(id => {
        const node = document.getElementById(id);
        if (node) node.textContent = rangeLabel;
      });
  }

  dashboardPeriodKey() {
    return this.dashYear + '-' + String(this.dashMonth + 1).padStart(2, '0');
  }

  getDashboardTransactions() {
    const key = this.dashboardPeriodKey(); // masih dipakai untuk label periode
    return window.financeStore.getTransactions()
      .filter(tx => this.inActiveRange_(this.toIsoDate_(tx.date)));
  }

  computeDashboardMetrics() {
    // MOBILE/DASHBOARD FIX: bila Rentang Data aktif tidak memuat transaksi, pakai SELURUH data
    // supaya Total Pemasukan/Pengeluaran & status belanja mencerminkan transaksi yang tercatat.
    const rowsMentah = window.financeStore.getTransactions();
    const efektif = this.filterRentangEfektif_(rowsMentah, (t) => t.date);
    const rows = efektif.rows;
    let income = 0;
    let expense = 0;

    rows.forEach(tx => {
      const amount = Number(tx.amount) || 0;
      if (tx.type === 'income') income += amount;
      else if (tx.type === 'expense') expense += amount;
    });

    const net = income - expense;
    return {
      income: income,
      expense: expense,
      net: net,
      savingsRate: income > 0 ? (net / income) * 100 : 0,
      count: rows.length
    };
  }

  refreshDashboardYears() {
    const yearSelect = document.getElementById('dash-year-select');
    if (!yearSelect) return;

    const years = new Set([new Date().getFullYear()]);
    window.financeStore.getTransactions().forEach(tx => {
      const year = parseInt(String(tx.date || '').slice(0, 4), 10);
      if (Number.isFinite(year) && year > 2000) years.add(year);
    });
    if (!years.has(this.dashYear)) years.add(this.dashYear);

    const sorted = Array.from(years).sort((a, b) => b - a);
    yearSelect.innerHTML = sorted.map(year => '<option value="' + year + '">' + year + '</option>').join('');
    yearSelect.value = String(this.dashYear);
  }

  initDashboardPeriod() {
    const monthSelect = document.getElementById('dash-month-select');
    const yearSelect = document.getElementById('dash-year-select');
    if (!monthSelect || !yearSelect) return;

    const names = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

    monthSelect.innerHTML = names
      .map((name, index) => '<option value="' + index + '">' + name + '</option>')
      .join('');
    monthSelect.value = String(this.dashMonth);

    this.refreshDashboardYears();
    yearSelect.value = String(this.dashYear);

    monthSelect.addEventListener('change', () => {
      this.dashMonth = Number(monthSelect.value);
      this.refreshDashboardData();
    });

    yearSelect.addEventListener('change', () => {
      this.dashYear = Number(yearSelect.value);
      this.refreshDashboardData();
    });
  }

  renderDashboard() {
    const cf = this.computeDashboardMetrics();
    const port = window.financeStore.getPortfolioMetrics();
    const daily = window.financeStore.getDailyMetrics();
    this.refreshDashboardYears();
    this.updateMonthLabels();

    // Top metrics
    const incomeEl = document.getElementById('dash-total-income');
    const expenseEl = document.getElementById('dash-total-expense');
    const netCashflowEl = document.getElementById('dash-net-cashflow');
    // Revisi BOS: latar kartu Arus Kas Bersih mengikuti nilai (<= 0 merah, > 0 hijau).
    const netflowCard = document.getElementById('dash-netflow-card');
    if (netflowCard) {
      const netPositive = Number(window.financeStore.getNetWorth() - window.financeStore.getPortfolioMetrics().totalCurrentValue) > 0;
      netflowCard.classList.toggle('is-positive', netPositive);
      netflowCard.classList.toggle('is-negative', !netPositive);
    }
    const savingsRateEl = document.getElementById('dash-savings-rate');
    const portValEl = document.getElementById('dash-portfolio-val');
    const portGainEl = document.getElementById('dash-portfolio-gain');

    if (incomeEl) incomeEl.textContent = window.formatIDR(cf.income);
    if (expenseEl) expenseEl.textContent = window.formatIDR(cf.expense);
    if (netCashflowEl) {
      netCashflowEl.textContent = window.formatIDR(cf.net);
      netCashflowEl.className = 'metric-value ' + (cf.net >= 0 ? 'text-income' : 'text-expense');
    }
    if (savingsRateEl) {
      // Revisi BOS: kartu Arus Kas Bersih memakai teks tetap.
      if (savingsRateEl) savingsRateEl.textContent = 'Jangan Besar Pasak Daripada Tiang';
    }
    if (portValEl) portValEl.textContent = window.formatIDR(port.totalCurrentValue);
    if (portGainEl) {
      // Revisi BOS: kartu tabungan menampilkan pesan tetap, bukan return investasi.
      portGainEl.textContent = 'Tingkatkan Terus Tabungan';
      portGainEl.style.color = '';
    }

    // Daily gauge status
    const dailyStatusText = document.getElementById('dash-daily-status-text');
    const dailyBadge = document.getElementById('dash-daily-badge');
    const dailyGauge = document.getElementById('dash-daily-gauge');
    const dailyRemaining = document.getElementById('dash-daily-remaining');
    const dailyPercent = document.getElementById('dash-daily-percent');

    if (dailyStatusText) {
      dailyStatusText.textContent = `${window.formatIDR(daily.totalToday)} terpakai dari batas ${window.formatIDR(daily.dailyLimit)}`;
    }
    if (dailyGauge) {
      dailyGauge.style.width = `${Math.min(100, daily.usagePercent)}%`;
      dailyGauge.style.backgroundColor = daily.isExceeded ? 'var(--expense-color)' : (daily.usagePercent > 75 ? 'var(--warning-color)' : 'var(--income-color)');
    }
    if (dailyBadge) {
      dailyBadge.textContent = daily.isExceeded ? 'Melebihi Batas' : (daily.usagePercent > 75 ? 'Hati-hati' : 'Aman');
      dailyBadge.className = 'badge ' + (daily.isExceeded ? 'badge-expense' : (daily.usagePercent > 75 ? 'badge-warning' : 'badge-income'));
    }
    if (dailyRemaining) {
      dailyRemaining.textContent = daily.remaining >= 0 ? `Sisa kuota: ${window.formatIDR(daily.remaining)}` : `Boros: ${window.formatIDR(Math.abs(daily.remaining))}`;
    }
    if (dailyPercent) {
      dailyPercent.textContent = `${daily.usagePercent.toFixed(0)}% terpakai`;
    }

    // Recent Transactions
    const recentTx = window.financeStore.getTransactions().slice(0, 5);
    const container = document.getElementById('dash-recent-tx-list');
    if (container) {
      if (recentTx.length === 0) {
        container.innerHTML = '<div class="text-sm text-muted" style="text-align: center; padding: 20px;">Belum ada riwayat transaksi.</div>';
      } else {
        container.innerHTML = recentTx.map(tx => this.renderTransactionItem(tx)).join('');
      }
    }
  }

  // --- Expenses View ---
  /** Rentang Data aktif (js/date-range.js) — dipakai memfilter tampilan. */
  /**
   * P0: saring berdasarkan Rentang Data aktif, TETAPI jangan biarkan pengguna melihat
   * grafik/daftar kosong padahal datanya ada (mis. transaksi bertanggal jauh di luar
   * rentang). Bila rentang tidak memuat satu pun baris, seluruh baris dipakai dan
   * penanda "di luar rentang" ditampilkan supaya pengguna tahu apa yang sedang dilihat.
   */
  filterRentangEfektif_(rows, ambilTanggal) {
    const range = globalThis.cashflowDateRange;
    const semua = Array.isArray(rows) ? rows : [];
    if (!range || typeof range.matches !== 'function') return { rows: semua, widened: false };
    const dalamRentang = semua.filter(r => range.matches(String(ambilTanggal(r) || '').slice(0, 10)));
    if (dalamRentang.length) return { rows: dalamRentang, widened: false };
    const widened = semua.length > 0;
    this.tandaiDiLuarRentang_(widened);
    return { rows: semua, widened };
  }

  /** Tampilkan/sembunyikan penanda bahwa data yang tampil berada di luar Rentang Data aktif. */
  tandaiDiLuarRentang_(aktif) {
    document.querySelectorAll('[data-range-notice]').forEach(node => { node.hidden = !aktif; });
  }
  inActiveRange_(date) {
    const range = globalThis.cashflowDateRange;
    if (!range || typeof range.matches !== 'function') return true;
    return range.matches(date);
  }

  /** Grafik histori pengeluaran harian (data nyata, mengikuti Rentang Data aktif). */
  /**
   * Indikator jumlah data lokal yang BELUM diakui server.
   * Sumber kebenaran: antrean sinkronisasi (financeStore.getSyncQueue()). Setiap item
   * antrean mewakili satu operasi yang belum mendapat acknowledgement server (create,
   * update, atau void — transaksi maupun tabungan), sehingga tidak ada penghitungan ganda:
   * item dihapus dari antrean hanya setelah server memberi acknowledgement sukses.
   */
  renderPendingSyncIndicator(queueCount) {
    const box = document.getElementById('pending-sync-indicator');
    if (!box) return;

    const count = typeof queueCount === 'number'
      ? queueCount
      : window.financeStore.getSyncQueue().length;
    const countEl = document.getElementById('pending-sync-count');
    const labelEl = document.getElementById('pending-sync-label');
    const hintEl = document.getElementById('pending-sync-hint');
    const titleEl = box.querySelector('.pending-sync-title');

    if (count > 0) {
      box.dataset.state = 'pending';
      if (titleEl) titleEl.textContent = 'Data Lokal Belum Tersinkron';
      if (countEl) countEl.textContent = String(count);
      if (labelEl) labelEl.textContent = 'data menunggu dikirim ke server';
      let retiredCount = 0;
      try { retiredCount = JSON.parse(localStorage.getItem('cf.syncRetired.v1') || '[]').length; } catch (error) { retiredCount = 0; }
      const perluTindakan = Number(this.pendingAttention || 0);
      if (hintEl) {
        // Kalimat dasar dipertahankan (kontrak UI yang sudah diuji) lalu ditambah rincian
        // supaya item yang perlu tindakan tidak pernah diam-diam.
        let teksHints = 'Data akan dikirim otomatis saat koneksi tersedia.';
        if (perluTindakan > 0) teksHints += ' ' + perluTindakan + ' data perlu tindakan.';
        if (retiredCount > 0) teksHints += ' ' + retiredCount + ' data tertunda (targetnya sudah tidak ada di server).';
        if (this.lastSyncError) teksHints += ' Pesan server: ' + this.lastSyncError + '.';
        hintEl.textContent = teksHints;
      }
      box.setAttribute('aria-label', count + ' data lokal menunggu dikirim ke server');
    } else {
      // Kondisi bersih: ringkas, menandakan semua data sudah tersinkron.
      box.dataset.state = 'clean';
      if (titleEl) titleEl.textContent = 'Semua Data Tersinkron';
      if (countEl) countEl.textContent = '0';
      if (labelEl) labelEl.textContent = 'data menunggu dikirim ke server';
      if (hintEl) hintEl.textContent = 'Tidak ada perubahan lokal yang tertunda.';
      box.setAttribute('aria-label', 'Semua data sudah tersinkron dengan server');
    }
  }

  /**
   * RINCIAN PER KATEGORI/SUMBER di bawah grafik (halaman Pengeluaran & Pemasukan).
   * Memakai data transaksi nyata + filterRentangEfektif_ (bila rentang aktif kosong,
   * seluruh data dipakai supaya rincian tidak ikut kosong bersama grafik).
   */
  /** "Expense Sources List" - daftar sumber pengeluaran dengan dropdown + ikon panah ke atas. */
  /** Grafik batang "Kategori Pengeluaran Terbesar" untuk halaman Laporan. */
  renderLargestExpenseBars_() {
    const legend = document.getElementById('expense-category-legend');
    if (!legend || !legend.parentElement) return;
    let wadah = document.getElementById('largest-expense-bars');
    if (!wadah) {
      wadah = document.createElement('div');
      wadah.id = 'largest-expense-bars';
      wadah.className = 'category-breakdown';
      wadah.style.marginTop = '14px';
      legend.parentElement.appendChild(wadah);
    }
    const semua = window.financeStore.getTransactions().filter(t => t.type === 'expense');
    const efektif = this.filterRentangEfektif_(semua, (t) => t.date);
    const per = new Map();
    efektif.rows.forEach(t => { const k = String(t.category || 'Lainnya'); per.set(k, (per.get(k) || 0) + (Number(t.amount) || 0)); });
    const total = [...per.values()].reduce((a, b) => a + b, 0);
    const urut = [...per.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (urut.length === 0) { wadah.innerHTML = ''; return; }
    wadah.innerHTML = '<div class="text-xs text-muted" style="margin-bottom:8px;">Kategori Pengeluaran Terbesar</div>' + urut.map(function (pasangan) {
      const nama = pasangan[0]; const nilai = pasangan[1];
      const persen = total > 0 ? (nilai / total) * 100 : 0;
      return '<div class="cb-row" style="padding:7px 0;"><div style="display:flex; justify-content:space-between; gap:10px;"><span class="font-medium">' + escapeHtml(nama) + '</span><span class="font-bold">' + window.formatIDR(nilai) + ' <span class="pct-muted">(' + persen.toFixed(1) + '%)</span></span></div><div style="height:8px; border-radius:999px; background: var(--bg-card-subtle); margin-top:6px; overflow:hidden;"><div style="height:100%; width:' + Math.max(2, Math.round(persen)) + '%; border-radius:999px; background: var(--expense-color);"></div></div></div>';
    }).join('');
  }

  renderExpenseSources_() {
    const canvas = document.getElementById('expense-history-chart');
    if (!canvas) return;
    let kartu = document.getElementById('expense-sources-card');
    if (!kartu) {
      kartu = document.createElement('div');
      kartu.id = 'expense-sources-card';
      kartu.className = 'card';
      kartu.style.marginTop = '16px';
      kartu.innerHTML = '<div class="card-header" style="display:flex; justify-content:space-between; align-items:center;">'
        + '<div class="card-title"><span>Expense Sources List</span></div>'
        + '<button type="button" class="btn btn-secondary btn-sm" id="expense-sources-toggle" aria-expanded="true" title="Buka/tutup daftar">&#9650;</button>'
        + '</div><div id="expense-sources-list" class="category-breakdown" style="margin-top: 6px;"></div>';
      const induk = canvas.closest('.card');
      if (induk && induk.parentElement) induk.parentElement.insertBefore(kartu, induk.nextSibling);
      else (document.querySelector('.main-content') || document.body).appendChild(kartu);
      const tombol = document.getElementById('expense-sources-toggle');
      tombol.addEventListener('click', function () {
        const daftar = document.getElementById('expense-sources-list');
        const terbuka = daftar.style.display !== 'none';
        daftar.style.display = terbuka ? 'none' : '';
        tombol.innerHTML = terbuka ? '&#9660;' : '&#9650;';
        tombol.setAttribute('aria-expanded', terbuka ? 'false' : 'true');
      });
    }
    const daftar = document.getElementById('expense-sources-list');
    if (!daftar) return;
    const semua = window.financeStore.getTransactions().filter(t => t.type === 'expense');
    const efektif = this.filterRentangEfektif_(semua, (t) => t.date);
    const per = new Map();
    efektif.rows.forEach(t => { const k = String(t.category || 'Lainnya'); per.set(k, (per.get(k) || 0) + (Number(t.amount) || 0)); });
    const total = [...per.values()].reduce((a, b) => a + b, 0);
    const urut = [...per.entries()].sort((a, b) => b[1] - a[1]);
    daftar.innerHTML = urut.length === 0 ? '<div class="text-sm text-muted" style="padding:8px 0;">Belum ada pengeluaran tercatat.</div>'
      : urut.map(([nama, nilai]) => '<div class="cb-row" style="padding:8px 0;"><div style="display:flex; justify-content:space-between; gap:10px;"><span class="font-medium">' + escapeHtml(nama) + '</span><span class="font-bold">' + window.formatIDR(nilai) + ' <span class="pct-muted">(' + (total > 0 ? ((nilai / total) * 100).toFixed(1) : '0.0') + '%)</span></span></div></div>').join('');
  }

  renderCategoryBreakdown_(canvasId, containerId, type, jenisLabel) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    // 1) pastikan wadah rincian ada, tepat di bawah kartu grafik (dibuat otomatis).
    let wadah = document.getElementById(containerId);
    if (!wadah) {
      const kartu = canvas.closest('.card');
      const panel = document.createElement('div');
      panel.className = 'card';
      panel.style.marginTop = '16px';
      panel.innerHTML = '<div class="card-header"><div class="card-title"><span>' + jenisLabel + '</span></div></div><div id="' + containerId + '" class="category-breakdown"></div>';
      if (kartu && kartu.parentElement) kartu.parentElement.insertBefore(panel, kartu.nextSibling);
      else (document.querySelector('.main-content') || document.body).appendChild(panel);
      wadah = document.getElementById(containerId);
    }
    if (!wadah) return;

    // 2) agregasi per kategori dari data nyata (dengan fallback rentang).
    const semua = window.financeStore.getTransactions().filter(t => t.type === type);
    const { rows } = this.filterRentangEfektif_(semua, (t) => t.date);
    const perKategori = new Map();
    rows.forEach(t => {
      const nama = String(t.category || 'Tanpa Kategori');
      perKategori.set(nama, (perKategori.get(nama) || 0) + (Number(t.amount) || 0));
    });
    const total = [...perKategori.values()].reduce((a, b) => a + b, 0);
    const urut = [...perKategori.entries()].sort((a, b) => b[1] - a[1]);

    if (urut.length === 0) {
      wadah.innerHTML = '<div class="text-sm text-muted" style="padding: 8px 0;">Belum ada data ' + (type === 'income' ? 'pemasukan' : 'pengeluaran') + ' pada rentang ini.</div>';
      return;
    }

    wadah.innerHTML = urut.map(([nama, nilai]) => {
      const persen = total > 0 ? ((nilai / total) * 100).toFixed(1) : '0.0';
      const lebar = total > 0 ? Math.max(2, Math.round((nilai / total) * 100)) : 0;
      return '<div class="cb-row" style="padding: 8px 0;">' +
        '<div style="display: flex; justify-content: space-between; gap: 10px; align-items: baseline;">' +
          '<span class="font-medium" style="min-width: 0; overflow-wrap: anywhere;">' + escapeHtml(nama) + '</span>' +
          '<span class="font-bold" style="white-space: nowrap;">' + window.formatIDR(nilai) + ' <span class="pct-muted">(' + persen + '%)</span></span>' +
        '</div>' +
        '<div style="height: 6px; border-radius: 999px; background: var(--bg-card-subtle); margin-top: 6px; overflow: hidden;">' +
          '<div style="height: 100%; width: ' + lebar + '%; border-radius: 999px; background: ' + (type === 'income' ? 'var(--income-color)' : 'var(--expense-color)') + ';"></div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  renderExpenseHistory() {
    const canvas = document.getElementById('expense-history-chart');
    const empty = document.getElementById('expense-history-empty');
    if (!canvas) return;

    const range = globalThis.cashflowDateRange;
    const rows = window.financeStore.getTransactions()
      .filter(t => t.type === 'expense')
      .map(t => ({ date: String(t.date || '').slice(0, 10), amount: Number(t.amount) || 0 }))
      // P0: bila tidak ada baris dalam rentang aktif, pakai seluruh data + penanda.
    .filter(row => row.date && (!range || typeof range.matches !== 'function' || range.matches(row.date)));

    const perDate = new Map();
    rows.forEach(row => perDate.set(row.date, (perDate.get(row.date) || 0) + row.amount));
    const dates = [...perDate.keys()].sort();
    const series = dates.map(date => ({ label: date.slice(5), income: 0, expense: perDate.get(date) }));

    // P0: bila rentang aktif tidak memuat data, PAKAI SELURUH data pengeluaran supaya grafik
    // tetap tampil (pengguna tidak melihat grafik kosong padahal transaksinya ada).
    if (series.length === 0) {
      const semuaExp = window.financeStore.getTransactions().filter(t => t.type === 'expense');
      const perTglSemua = new Map();
      semuaExp.forEach(t => { const d = String(t.date || '').slice(0, 10); if (d) perTglSemua.set(d, (perTglSemua.get(d) || 0) + (Number(t.amount) || 0)); });
      [...perTglSemua.keys()].sort().forEach(d => series.push({ label: d.slice(5), income: 0, expense: perTglSemua.get(d) }));
      if (series.length) this.tandaiDiLuarRentang_(true);
    }
    if (series.length === 0) {
      if (empty) empty.hidden = false;
      canvas.style.display = 'none';
      if (window.FinCharts) window.FinCharts.renderCashFlowChart('expense-history-chart', []);
      return;
    }

    if (empty) empty.hidden = true;
    canvas.style.display = '';
    if (window.FinCharts) setTimeout(() => window.FinCharts.renderCashFlowChart('expense-history-chart', series), 30);

    // P0 LEBAR_RENTANG_FALLBACK: jangan tampilkan grafik kosong bila data ada di luar rentang aktif.
    if (series.length === 0) {
      const semua = (window.financeStore.getTransactions().filter(t => t.type === 'expense')) || [];
      if (semua.length) {
        const perTgl = new Map();
        semua.forEach(r => { const d = String(r.date || r.dateBought || '').slice(0, 10); if (d) perTgl.set(d, (perTgl.get(d) || 0) + (Number(r.amount ?? r.currentPrice ?? r.buyPrice) || 0)); });
        const tgl = [...perTgl.keys()].sort();
        tgl.forEach(d => series.push({ label: d.slice(5), income: 0, expense: perTgl.get(d) }));
        this.tandaiDiLuarRentang_(true);
      }
    }
  }

  /**
   * Tanggal hari ini menurut zona waktu LOKAL perangkat (BUKAN UTC).
   * Sebelumnya aplikasi memakai new Date().toISOString() yang menggeser tanggal
   * (di WIB/UTC+7, antara 00:00-06:59 tanggal default menjadi HARI KEMARIN).
   */
  todayLocalIso_() {
    return this.localIsoOffset_(0);
  }

  /** Tanggal lokal bergeser sejumlah hari (negatif = ke belakang). */
  localIsoOffset_(days) {
    const d = new Date();
    d.setDate(d.getDate() + (Number(days) || 0));
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  renderExpenses() {
    const daily = window.financeStore.getDailyMetrics();
    const sumEl = document.getElementById('expense-today-sum');
    const gaugeEl = document.getElementById('expense-daily-gauge');
    const infoEl = document.getElementById('expense-daily-info');
    const pillEl = document.getElementById('expense-daily-status-pill');

    if (sumEl) sumEl.textContent = window.formatIDR(daily.totalToday);
    if (infoEl) infoEl.textContent = `Batas Harian: ${window.formatIDR(daily.dailyLimit)} (Sisa: ${window.formatIDR(Math.max(0, daily.remaining))})`;
    if (gaugeEl) {
      gaugeEl.style.width = `${Math.min(100, daily.usagePercent)}%`;
      gaugeEl.style.backgroundColor = daily.isExceeded ? 'var(--expense-color)' : (daily.usagePercent > 75 ? 'var(--warning-color)' : 'var(--income-color)');
    }
    if (pillEl) {
      pillEl.textContent = daily.isExceeded ? 'Over Budget' : (daily.usagePercent > 75 ? 'Mendekati Limit' : 'Terkendali');
      pillEl.className = 'badge ' + (daily.isExceeded ? 'badge-expense' : (daily.usagePercent > 75 ? 'badge-warning' : 'badge-income'));
    }

    // Filter transactions
    const allTx = window.financeStore.getTransactions().filter(t => t.type === 'expense');
    // Batch 16: filter berbasis tanggal LOKAL (sebelumnya UTC sehingga meleset di dini hari).
    const todayStr = this.todayLocalIso_();
    const yesterdayStr = this.localIsoOffset_(-1);
    const sevenDaysStr = this.localIsoOffset_(-7);
    const monthPrefix = todayStr.substring(0, 7);

    let filtered = allTx.filter(t => {
      // Rentang Data aktif (From & To inklusif)
      if (!this.inActiveRange_(t.date)) return false;

      // Date filter
      if (this.expenseFilter === 'today' && t.date !== todayStr) return false;
      if (this.expenseFilter === 'yesterday' && t.date !== yesterdayStr) return false;
      if (this.expenseFilter === 'week' && t.date < sevenDaysStr) return false;
      if (this.expenseFilter === 'month' && !t.date.startsWith(monthPrefix)) return false;

      // Category filter
      if (this.expenseCategory !== 'all' && t.category !== this.expenseCategory) return false;

      // Search query
      if (this.expenseSearchQuery) {
        const q = this.expenseSearchQuery.toLowerCase();
        const matchTitle = (t.title || '').toLowerCase().includes(q);
        const matchNote = (t.note || '').toLowerCase().includes(q);
        const matchCat = (t.category || '').toLowerCase().includes(q);
        if (!matchTitle && !matchNote && !matchCat) return false;
      }

      return true;
    });

    const container = document.getElementById('expense-list-container');
    if (container) {
      // FIX FINAL: tabel histori SELALU dirender (tidak bergantung filter/rentang), sehingga
      // setiap transaksi tampil dan tombol Edit/Hapus tersedia di tiap baris (pola Tabungan).
      const efektifExp = this.filterRentangEfektif_(allTx, (t) => t.date);
      container.setAttribute('data-histori-luar-rentang', efektifExp.widened ? '1' : '0');
      this.renderTxTable_('expense-list-container', efektifExp.rows, 'expense');
    }
  }

  setExpenseFilter(filterName, btn) {
    this.expenseFilter = filterName;
    if (btn) {
      btn.parentElement.querySelectorAll('.pill-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    }
    this.renderExpenses();
  }

  filterExpenseCategory(cat) {
    this.expenseCategory = cat;
    this.renderExpenses();
  }

  searchExpenses(query) {
    this.expenseSearchQuery = query;
    this.renderExpenses();
  }

  // --- Income View ---
  renderIncome() {
    const cf = window.financeStore.getCashFlowMetrics();
    const totalValEl = document.getElementById('income-total-val');
    const netValEl = document.getElementById('income-net-val');
    const savingsEl = document.getElementById('income-savings-percent');

    if (totalValEl) totalValEl.textContent = window.formatIDR(cf.totalIncome);
    if (netValEl) {
      netValEl.textContent = window.formatIDR(cf.netCashFlow);
      netValEl.style.color = cf.netCashFlow >= 0 ? 'var(--income-color)' : 'var(--expense-color)';
    }
    if (savingsEl) savingsEl.textContent = `${cf.savingsRate.toFixed(1)}%`;

    const incomeTx = window.financeStore.getTransactions()
      .filter(t => t.type === 'income')
      .filter(t => this.inActiveRange_(t.date));
    const container = document.getElementById('income-list-container');
    if (container) {
      // FIX FINAL: satu jalur — tabel histori selalu dirender + fallback rentang (pola Tabungan).
      // Sumber: SELURUH pemasukan (fallback rentang menangani penyaringan) — sama seperti Pengeluaran.
      const efektifInc = this.filterRentangEfektif_(window.financeStore.getTransactions().filter(t => t.type === 'income'), (t) => t.date);
      container.setAttribute('data-histori-luar-rentang', efektifInc.widened ? '1' : '0');
      this.renderTxTable_('income-list-container', efektifInc.rows, 'income');
    }
  }

  // --- Portfolio View ---
  /** Grafik histori tabungan (akumulasi nominal per tanggal transaksi, data nyata). */
  /**
   * Nilai tabungan aktual. Field mentah investasi TIDAK memuat `currentValue`;
   * nilainya dihitung sama seperti store.getPortfolioMetrics():
   *   unit × unitMultiplier × currentPrice.
   */
  savingValue_(inv) {
    const multiplier = Number(inv.unitMultiplier) || 1;
    const units = (Number(inv.units) || 0) * multiplier;
    return units * (Number(inv.currentPrice) || 0);
  }

  /** Grafik histori tabungan (akumulasi nilai tabungan per tanggal transaksi). */
  /**
   * Grafik "Histori Pemasukan": menampilkan SELURUH transaksi PEMASUKAN per tanggal
   * dalam Rentang Data aktif (sebelumnya kanvas ini keliru diisi data tabungan sehingga
   * hanya tanggal tabungan yang tampak dan pemasukan lain hilang).
   */
  renderIncomeHistory_() {
    const canvas = document.getElementById('income-savings-chart');
    if (!canvas) return;
    const empty = document.getElementById('income-savings-empty');
    const semua = window.financeStore.getTransactions().filter(t => t.type === 'income');
    const efektif = this.filterRentangEfektif_(semua, (t) => t.date);
    const perTanggal = new Map();
    efektif.rows.forEach(t => { const d = String(t.date || '').slice(0, 10); if (d) perTanggal.set(d, (perTanggal.get(d) || 0) + (Number(t.amount) || 0)); });
    const tanggal = [...perTanggal.keys()].sort();
    const series = tanggal.map(d => ({ label: d.slice(5), income: perTanggal.get(d), expense: 0 }));
    if (series.length === 0) {
      if (empty) empty.hidden = false;
      canvas.style.display = 'none';
      if (window.FinCharts) window.FinCharts.renderCashFlowChart('income-savings-chart', []);
      return;
    }
    if (empty) empty.hidden = true;
    canvas.style.display = '';
    if (window.FinCharts) setTimeout(() => window.FinCharts.renderCashFlowChart('income-savings-chart', series), 30);
  }

  renderSavingsHistory() {
    // REVISI: kanvas pemasukan TIDAK lagi diisi data tabungan (penyebab data pemasukan hilang).
    const canvases = [
      { canvasId: 'savings-history-chart', emptyId: 'savings-history-empty' }
    ].filter(entry => document.getElementById(entry.canvasId));
    if (canvases.length === 0) return;

    const store = window.financeStore;
    const list = (store && typeof store.getInvestments === 'function' ? store.getInvestments() : []) || [];
    const range = globalThis.cashflowDateRange;
    const rows = list
      .map(inv => ({ date: String(inv.dateBought || '').slice(0, 10), value: this.savingValue_(inv) }))
      .filter(row => row.date && (!range || typeof range.matches !== 'function' || range.matches(row.date)));

    // P0: bila tidak ada tabungan dalam rentang aktif, pakai seluruh tabungan (grafik tetap tampil).
    if (rows.length === 0) {
      const semuaInv = (store && typeof store.getInvestments === 'function' ? store.getInvestments() : []) || [];
      const ulang = semuaInv.map(inv => ({ date: String(inv.dateBought || '').slice(0, 10), value: this.savingValue_(inv) })).filter(r => r.date);
      if (ulang.length) { rows.push(...ulang); this.tandaiDiLuarRentang_(true); }
    }

    const perDate = new Map();
    rows.forEach(row => perDate.set(row.date, (perDate.get(row.date) || 0) + row.value));
    const dates = [...perDate.keys()].sort();
    // FIX: tinggi batang harus PROPORSIONAL dengan nominal transaksi tanggal tersebut.
    // Sebelumnya memakai nilai akumulasi (running) sehingga batang tampak seragam
    // dan transaksi kecil tidak terlihat perbedaannya.
    const series = dates.map(date => ({
      label: date.slice(5),
      income: perDate.get(date),
      expense: 0
    }));

    canvases.forEach(entry => {
      const canvas = document.getElementById(entry.canvasId);
      const empty = document.getElementById(entry.emptyId);
      if (series.length === 0) {
        if (empty) empty.hidden = false;
        if (canvas) canvas.style.display = 'none';
        return;
      }
      if (empty) empty.hidden = true;
      if (canvas) canvas.style.display = '';
      if (window.FinCharts) {
        setTimeout(() => window.FinCharts.renderCashFlowChart(entry.canvasId, series, { incomeColorTop: '#14532d', incomeColorBottom: '#065f46' }), 30);
      }
    });

    // P0 LEBAR_RENTANG_FALLBACK: jangan tampilkan grafik kosong bila data ada di luar rentang aktif.
    if (series.length === 0) {
      const semua = (window.financeStore.getInvestments()) || [];
      if (semua.length) {
        const perTgl = new Map();
        semua.forEach(r => { const d = String(r.date || r.dateBought || '').slice(0, 10); if (d) perTgl.set(d, (perTgl.get(d) || 0) + (Number(r.amount ?? r.currentPrice ?? r.buyPrice) || 0)); });
        const tgl = [...perTgl.keys()].sort();
        tgl.forEach(d => series.push({ label: d.slice(5), income: 0, expense: perTgl.get(d) }));
        this.tandaiDiLuarRentang_(true);
      }
    }
  }

  renderPortfolio() {
    const port = window.financeStore.getPortfolioMetrics();

    const valEl = document.getElementById('port-total-value');
    const capEl = document.getElementById('port-total-capital');
    const profitEl = document.getElementById('port-total-profit');
    const profitPercentEl = document.getElementById('port-profit-percent');
    const topAssetEl = document.getElementById('port-top-asset');
    const topValEl = document.getElementById('port-top-val');

    if (valEl) valEl.textContent = window.formatIDR(port.totalCurrentValue);
    if (capEl) capEl.textContent = window.formatIDR(port.totalInvested);
    if (profitEl) {
      profitEl.textContent = window.formatIDR(port.totalProfitLoss);
      profitEl.style.color = port.totalProfitLoss >= 0 ? 'var(--income-color)' : 'var(--expense-color)';
    }
    if (profitPercentEl) {
      profitPercentEl.textContent = window.formatPercent(port.totalProfitLossPercent);
      profitPercentEl.style.color = port.totalProfitLoss >= 0 ? 'var(--income-color)' : 'var(--expense-color)';
    }

    // Find top asset by value
    if (port.items && port.items.length > 0) {
      const sorted = [...port.items].sort((a, b) => b.currentValue - a.currentValue);
      const top = sorted[0];
      if (topAssetEl) topAssetEl.textContent = `${top.code} - ${top.name}`;
      if (topValEl) topValEl.textContent = `${window.formatIDR(top.currentValue)} (${((top.currentValue / port.totalCurrentValue) * 100).toFixed(1)}%)`;
    } else {
      if (topAssetEl) topAssetEl.textContent = '-';
      if (topValEl) topValEl.textContent = '-';
    }

    // Render table
    let items = port.items;
    if (this.portfolioCategory !== 'all') {
      items = items.filter(item => item.category === this.portfolioCategory);
    }

    const tbody = document.getElementById('portfolio-table-body');
    if (tbody) {
      if (items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 30px;">Tidak ada aset dalam kategori ini.</td></tr>';
      } else {
        tbody.innerHTML = items.map(inv => {
          const savingDate = String(inv.dateBought || '').slice(0, 10);
          return `
            <tr>
              <td>
                <div class="font-bold">${escapeHtml(inv.category || inv.name)}</div>
                <div class="text-xs text-muted">${escapeHtml(inv.notes ? inv.notes : (inv.name && inv.name !== inv.category ? inv.name : inv.code))}</div>
              </td>
              <td>
                <span class="badge" style="background: ${CATEGORY_COLORS[inv.category] || '#6366f1'}25; color: ${CATEGORY_COLORS[inv.category] || '#6366f1'}">
                  ${inv.category}
                </span>
              </td>
              <td>
                <div class="font-bold">${window.formatIDR(inv.currentValue)}</div>
                <div class="text-xs text-muted">${savingDate || '-'}</div>
              </td>
              <td style="text-align: right;">
                <div style="display: flex; flex-direction: row; flex-wrap: nowrap; gap: 6px; justify-content: flex-end; align-items: center;">
                <button class="btn btn-secondary btn-sm" style="min-height: 34px; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;" onclick="app.quickEditPrice('${escapeHtml(inv.id)}', ${Number(inv.currentPrice) || 0})" title="Edit nominal tabungan">&#9998; Edit</button>
                <button class="btn btn-secondary btn-sm" style="min-height: 34px; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; color: var(--expense-color);" onclick="app.deleteInvestment('${escapeHtml(inv.id)}')" title="Hapus tabungan">&#128465; Hapus</button>
                </div>
              </td>
            </tr>
          `;
        }).join('');
      }
    }
  }

  setPortfolioCategory(cat, btn) {
    this.portfolioCategory = cat;
    if (btn) {
      btn.parentElement.querySelectorAll('.pill-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    }
    this.renderPortfolio();
  }

  quickEditPrice(id, currentPrice) {
    const input = prompt('Masukkan harga pasar terkini (Rp):', currentPrice);
    if (input !== null) {
      const price = parseFloat(input);
      if (!isNaN(price) && price > 0) {
        window.financeStore.updateInvestment(id, { currentPrice: price });
        this.showToast('Harga aset berhasil diperbarui');
      }
    }
  }

  async deleteInvestment(id) {
    if (!confirm('Yakin ingin menghapus aset investasi ini dari portofolio?')) return;

    const current = window.financeStore.getInvestments().find(item => item.id === id);
    // AUDIT: catat bukti hapus supaya salinan lokal tidak muncul kembali (selaras transaksi).
    if (window.financeStore && typeof window.financeStore.recordVoided_ === 'function') {
      window.financeStore.recordVoided_(current || { id: id });
    }
    await window.financeStore.deleteInvestment(id);

    const adaCreateTertunda = window.financeStore.getSyncQueue().some(entry =>
      entry.kind === 'investment' && entry.op === 'create' && String(entry.data && entry.data.id) === String(id)
    );

    if (adaCreateTertunda && typeof window.financeStore.cancelPendingCreate === 'function') {
      // Belum pernah diakui server: BATALKAN create-nya supaya aset yang sudah dihapus tidak
      // pernah terkirim (sebelumnya create tetap dikirim → aset muncul kembali di semua perangkat).
      window.financeStore.cancelPendingCreate(id, 'Aset dihapus sebelum sinkronisasi create', 'investment');
      this.updateSyncStatus();
    } else if (current) {
      window.financeStore.enqueueSync('investment', 'void', {
        id: id,
        version: current.version,
        clientRef: current.clientRef || ''
      });
      this.updateSyncStatus();
      await this.processSyncQueue();

      // Jangan mengklaim sukses bila void belum diakui server.
      const stillQueued = window.financeStore.getSyncQueue().some(entry =>
        entry.kind === 'investment' && entry.op === 'void' && String(entry.data.id) === String(id)
      );
      if (stillQueued) {
        this.showToast('Dihapus lokal — belum terkonfirmasi server, akan dicoba lagi');
        this.render();
        return;
      }
    }

    this.showToast('Aset berhasil dihapus');
  }

  // --- Reports View ---


  /**
   * RINGKASAN KEUANGAN (halaman Laporan) - Donut Chart 4 komponen sesuai Rentang Data aktif:
   * Pemasukan (hijau muda), Pengeluaran (merah), Tabungan (hijau tua), Uang Tersimpan (kuning emas).
   * Uang Tersimpan = selisih Pemasukan - Pengeluaran.
   */
  renderReportsSummary_() {
    let wadah = document.getElementById('reports-summary');
    if (!wadah) {
      const view = document.getElementById('view-reports') || document.querySelector('.main-content');
      if (!view) return;
      wadah = document.createElement('div');
      wadah.id = 'reports-summary';
      view.insertBefore(wadah, view.firstChild);
    }

    const rentang = globalThis.cashflowDateRange;
    const dalamRentang = (tanggal) => (!rentang || typeof rentang.matches !== 'function' || rentang.matches(String(tanggal || '').slice(0, 10)));
    const trx = window.financeStore.getTransactions();
    const pemasukan = trx.filter(t => t.type === 'income' && dalamRentang(t.date));
    const pengeluaran = trx.filter(t => t.type === 'expense' && dalamRentang(t.date));
    const nilaiPemasukan = pemasukan.reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const nilaiPengeluaran = pengeluaran.reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const inv = (window.financeStore.getInvestments ? window.financeStore.getInvestments() : []) || [];
    const invRentang = inv.filter(v => dalamRentang(v.dateBought));
    const nilaiTabungan = invRentang.reduce((a, v) => a + (Number(this.savingValue_(v)) || 0), 0);
    const nilaiTersimpan = Math.max(0, nilaiPemasukan - nilaiPengeluaran);

    // jumlah hari pada rentang aktif
    const semuaTgl = trx.map(t => String(t.date || '').slice(0, 10)).filter(Boolean).sort();
    let hari = 1;
    if (rentang && typeof rentang.get === 'function') {
      const r = rentang.get() || {};
      const dari = new Date(String(r.from || semuaTgl[0] || '').slice(0, 10));
      const sampai = new Date(String(r.to || semuaTgl[semuaTgl.length - 1] || '').slice(0, 10));
      if (!isNaN(dari) && !isNaN(sampai)) hari = Math.max(1, Math.round((sampai - dari) / 86400000) + 1);
    }
    const rasioTabungan = nilaiPemasukan > 0 ? (nilaiTabungan / nilaiPemasukan) * 100 : 0;
    const rataHarian = nilaiPengeluaran / hari;
    const settings = window.financeStore.getSettings ? window.financeStore.getSettings() : {};
    const batasHarian = Number(settings && settings.dailyBudget) || 0;
    const rasioHarian = batasHarian > 0 ? (rataHarian / batasHarian) * 100 : 0;
    const rasioBeban = nilaiPemasukan > 0 ? (nilaiPengeluaran / nilaiPemasukan) * 100 : 0;

    const perKategori = new Map();
    inv.forEach(v => { const k = String(v.category || 'Lainnya'); perKategori.set(k, (perKategori.get(k) || 0) + (Number(this.savingValue_(v)) || 0)); });
    const totalPorto = [...perKategori.values()].reduce((a, b) => a + b, 0);
    const urutKategori = [...perKategori.entries()].sort((a, b) => b[1] - a[1]);
    const jumlahKategori = urutKategori.length;
    const porsiTerbesar = totalPorto > 0 && jumlahKategori ? (urutKategori[0][1] / totalPorto) * 100 : 0;

    const KOMPONEN = [
      { label: 'Pemasukan', nilai: nilaiPemasukan, warna: '#10b981' },
      { label: 'Pengeluaran', nilai: nilaiPengeluaran, warna: '#ef4444' },
      { label: 'Tabungan', nilai: nilaiTabungan, warna: '#065f46' },
      { label: 'Uang Tersimpan', nilai: nilaiTersimpan, warna: '#f59e0b' }
    ];
    const totalDonut = KOMPONEN.reduce((a, k) => a + k.nilai, 0);
    const legenda = KOMPONEN.map(k => {
      const persen = totalDonut > 0 ? (k.nilai / totalDonut) * 100 : 0;
      return `<div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:8px 0; border-bottom:1px dashed var(--border-subtle);">
        <span style="display:flex; align-items:center; gap:8px; min-width:0;">
          <span style="width:10px; height:10px; border-radius:50%; background:${k.warna}; flex:0 0 auto;"></span>
          <span class="font-medium">${k.label}</span>
        </span>
        <span class="font-bold" style="white-space:nowrap;">${window.formatIDR(k.nilai)} <span class="pct-muted">(${persen.toFixed(1)}%)</span></span>
      </div>`;
    }).join('');
    const rincianPorto = urutKategori.length
      ? urutKategori.map(p => {
          const persen = totalPorto > 0 ? (p[1] / totalPorto) * 100 : 0;
          return `<div style="padding:6px 0;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
              <span class="font-medium" style="min-width:0; overflow-wrap:anywhere;">${escapeHtml(p[0])}</span>
              <span class="font-bold" style="white-space:nowrap;">${window.formatIDR(p[1])} <span class="pct-muted">(${persen.toFixed(1)}%)</span></span>
            </div>
            <div style="height:8px; border-radius:999px; background:var(--bg-card-subtle); margin-top:5px; overflow:hidden;">
              <div style="height:100%; width:${Math.max(2, Math.round(persen))}%; border-radius:999px; background:#065f46;"></div>
            </div>
          </div>`;
        }).join('')
      : '<div class="text-xs text-muted">Belum ada aset tabungan.</div>';

    wadah.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header"><div class="card-title"><span>Ringkasan Keuangan</span></div></div>
        <canvas id="reports-donut" style="width:100%; height:240px;"></canvas>
        <div style="margin-top:6px;">${legenda}</div>
      </div>

      <!-- Kartu terpisah untuk indikator keuangan (struktur & urutan dipertahankan) -->
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header"><div class="card-title"><span>Indikator Keuangan</span></div></div>
        <div style="display:flex; flex-direction:column; gap:2px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 0; border-bottom:1px dashed var(--border-subtle);">
            <span class="font-medium">Rasio Tabungan</span>
            <span class="font-bold" style="white-space:nowrap;">${rasioTabungan.toFixed(1)}%</span>
          </div>
          <div class="text-xs text-muted" style="padding-bottom:8px;">Tabungan ${window.formatIDR(nilaiTabungan)} dari pemasukan ${window.formatIDR(nilaiPemasukan)}</div>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 0; border-bottom:1px dashed var(--border-subtle);">
            <span class="font-medium">Rasio Pengeluaran Harian</span>
            <span class="font-bold" style="white-space:nowrap;">${batasHarian > 0 ? rasioHarian.toFixed(1) + '%' : window.formatIDR(rataHarian) + '/hari'}</span>
          </div>
          <div class="text-xs text-muted" style="padding-bottom:8px;">Rata-rata ${window.formatIDR(rataHarian)} per hari selama ${hari} hari${batasHarian > 0 ? ' (batas harian ' + window.formatIDR(batasHarian) + ')' : ''}</div>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 0;">
            <span class="font-medium">Beban Pengeluaran</span>
            <span class="font-bold" style="white-space:nowrap;">${rasioBeban.toFixed(1)}%</span>
          </div>
          <div class="text-xs text-muted" style="padding-bottom:6px;">Pengeluaran ${window.formatIDR(nilaiPengeluaran)} dibanding pemasukan ${window.formatIDR(nilaiPemasukan)} &mdash; ${rasioBeban <= 60 ? 'terkendali' : (rasioBeban <= 90 ? 'perlu perhatian' : 'melebihi pemasukan')}</div>
          <div style="height:8px; border-radius:999px; background:var(--bg-card-subtle); overflow:hidden; margin-bottom:12px;">
            <div style="height:100%; width:${Math.min(100, Math.max(2, Math.round(rasioBeban)))}%; border-radius:999px; background:${rasioBeban <= 60 ? '#10b981' : (rasioBeban <= 90 ? '#f59e0b' : '#ef4444')};"></div>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 0 4px;">
            <span class="font-medium">Diversifikasi Portofolio</span>
            <span class="font-bold" style="white-space:nowrap;">${jumlahKategori} Kategori</span>
          </div>
          <div class="text-xs text-muted" style="padding-bottom:6px;">${totalPorto > 0 ? 'Total portofolio ' + window.formatIDR(totalPorto) + ' | porsi terbesar ' + porsiTerbesar.toFixed(1) + '%' : 'Belum ada aset tabungan'}</div>
          <div>${rincianPorto}</div>
        </div>
      </div>`;

    // Donut Chart 4 komponen.
    const canvas = document.getElementById('reports-donut');
    if (canvas) {
      const dpr = window.devicePixelRatio || 1;
      const lebar = canvas.clientWidth || (canvas.parentElement ? canvas.parentElement.clientWidth : 320) || 320;
      const tinggi = 240;
      canvas.width = Math.round(lebar * dpr);
      canvas.height = Math.round(tinggi * dpr);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, lebar, tinggi);
      const cx = lebar / 2;
      const cy = tinggi / 2;
      const luar = Math.max(40, Math.min(cx, cy) - 8);
      const dalam = luar * 0.6;
      if (totalDonut <= 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Tidak ada data pada Rentang Data ini', cx, cy);
      } else {
        let mulai = -Math.PI / 2;
        KOMPONEN.forEach(k => {
          if (k.nilai <= 0) return;
          const sudut = (k.nilai / totalDonut) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, luar, mulai, mulai + sudut);
          ctx.closePath();
          ctx.fillStyle = k.warna;
          ctx.fill();
          mulai += sudut;
        });
        ctx.beginPath();
        ctx.arc(cx, cy, dalam, 0, Math.PI * 2);
        ctx.fillStyle = getComputedStyle(document.body).backgroundColor || '#ffffff';
        ctx.fill();
        ctx.fillStyle = '#8b8b8b';
        ctx.font = '600 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Rp Masuk - Rp Keluar', cx, cy - 4);
        ctx.fillStyle = '#111111';
        ctx.font = '700 13px system-ui, sans-serif';
        ctx.fillText(window.formatIDR(nilaiTersimpan), cx, cy + 14);
      }
    }

    const sEl = document.getElementById('health-savings-rate');
    const eEl = document.getElementById('health-expense-rate');
    const aEl = document.getElementById('health-asset-count');
    if (sEl) { sEl.textContent = rasioTabungan.toFixed(1) + '%'; sEl.className = 'font-bold ' + (rasioTabungan >= 20 ? 'text-income' : 'text-warning'); }
    if (eEl) { eEl.textContent = rasioBeban.toFixed(1) + '%'; eEl.className = 'font-bold ' + (rasioBeban <= 60 ? 'text-income' : 'text-expense'); }
    if (aEl) { aEl.textContent = jumlahKategori + ' Kategori' + (totalPorto > 0 ? ' | Terbesar ' + porsiTerbesar.toFixed(1) + '%' : ''); }
  }

  renderReports() {
    const cf = window.financeStore.getCashFlowMetrics();
    const port = window.financeStore.getPortfolioMetrics();

    const savingsRate = cf.savingsRate;
    const expenseRate = cf.totalIncome > 0 ? (cf.totalExpense / cf.totalIncome) * 100 : 0;

    const sEl = document.getElementById('health-savings-rate');
    const eEl = document.getElementById('health-expense-rate');
    const aEl = document.getElementById('health-asset-count');

    if (sEl) {
      sEl.textContent = `${savingsRate.toFixed(1)}%`;
      sEl.className = 'font-bold ' + (savingsRate >= 20 ? 'text-income' : 'text-warning');
    }
    if (eEl) {
      eEl.textContent = `${expenseRate.toFixed(1)}%`;
      eEl.className = 'font-bold ' + (expenseRate <= 60 ? 'text-income' : 'text-expense');
    }
    if (aEl) {
      aEl.textContent = `${port.items.length} Aset (${Object.keys(port.categoryAllocation).length} Kategori)`;
    }
    this.renderReportsSummary_();
    this.renderLargestExpenseBars_();
  }

  // --- Charts Rendering ---
  renderCharts() {
    // 1. Cash Flow Bar Chart
    const transactions = this.getDashboardTransactions();
    const today = new Date();
    const isCurrentMonth = this.dashYear === today.getFullYear() && this.dashMonth === today.getMonth();
    const series = [];

    if (isCurrentMonth) {
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        // FINAL (perbaikan regresi): tanggal harus mengikuti HARI pada loop (d), bukan
        // "hari ini" yang konstan. Sebelumnya semua 7 batang memakai tanggal hari ini
        // sehingga nilainya seragam dan data hari lain (termasuk pemasukan) tidak tampil.
        const dateStr = (function () {
          const p = (n) => String(n).padStart(2, '0');
          return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
        })();
        const dayName = d.toLocaleDateString('id-ID', { weekday: 'short' });

        let inc = 0;
        let exp = 0;
        transactions.forEach(t => {
          if (String(t.date || '').slice(0, 10) === dateStr) {
            if (t.type === 'income') inc += t.amount;
            if (t.type === 'expense') exp += t.amount;
          }
        });
        series.push({ label: dayName, income: inc, expense: exp });
      }
    } else {
      const daysInMonth = new Date(this.dashYear, this.dashMonth + 1, 0).getDate();
      const weeks = Math.ceil(daysInMonth / 7);
      for (let w = 0; w < weeks; w += 1) {
        const from = w * 7 + 1;
        const to = Math.min(daysInMonth, from + 6);
        let inc = 0;
        let exp = 0;
        const monthPrefix = String(this.dashYear) + '-' + String(this.dashMonth + 1).padStart(2, '0');
        transactions.forEach(t => {
          const iso = String(t.date || '').slice(0, 10);
          if (!iso.startsWith(monthPrefix)) return; // jangan mencampur bulan/tahun lain
          const day = parseInt(iso.slice(8, 10), 10);
          if (Number.isFinite(day) && day >= from && day <= to) {
            if (t.type === 'income') inc += t.amount;
            if (t.type === 'expense') exp += t.amount;
          }
        });
        series.push({ label: 'Mgg ' + (w + 1), income: inc, expense: exp });
      }
    }

    window.FinCharts.renderCashFlowChart('cashflow-bar-chart', series);

    // 2. Portfolio Allocation Donut
    const port = window.financeStore.getPortfolioMetrics();
    const portSlices = [];
    Object.entries(port.categoryAllocation).forEach(([cat, val]) => {
      portSlices.push({
        label: cat,
        value: val,
        color: CATEGORY_COLORS[cat] || '#6366f1'
      });
    });

    window.FinCharts.renderDonutChart('portfolio-donut-chart', portSlices, {
      centerTitle: 'Total Aset',
      centerValue: (port.totalCurrentValue / 1000000).toFixed(1) + ' Jt'
    });

    // Portfolio Legend
    const legendEl = document.getElementById('portfolio-chart-legend');
    if (legendEl) {
      const total = port.totalCurrentValue || 1;
      legendEl.innerHTML = portSlices.map(s => {
        const pct = ((s.value / total) * 100).toFixed(1);
        return `<span style="display: flex; align-items: center; gap: 5px;">
          <span style="width: 8px; height: 8px; border-radius: 2px; background: ${s.color};"></span>
          ${escapeHtml(s.label)} (${pct}%)
        </span>`;
      }).join('');
    }

    // 3. Expense Category Donut for Reports
    const expenseTx = transactions.filter(t => t.type === 'expense');
    const catMap = {};
    expenseTx.forEach(t => {
      const c = t.category || 'Lain-lain';
      catMap[c] = (catMap[c] || 0) + t.amount;
    });

    const expSlices = Object.entries(catMap).map(([cat, val]) => ({
      label: cat,
      value: val,
      color: CATEGORY_COLORS[cat] || '#64748b'
    })).sort((a, b) => b.value - a.value);

    const totalExp = expenseTx.reduce((sum, t) => sum + t.amount, 0);

    window.FinCharts.renderDonutChart('expense-category-donut', expSlices, {
      centerTitle: 'Total Belanja',
      centerValue: (totalExp / 1000000).toFixed(1) + ' Jt'
    });

    const expLegend = document.getElementById('expense-category-legend');
    if (expLegend) {
      expLegend.innerHTML = expSlices.slice(0, 5).map(s => {
        const pct = totalExp > 0 ? ((s.value / totalExp) * 100).toFixed(1) : 0;
        return `
          <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.85rem;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="width: 10px; height: 10px; border-radius: 3px; background: ${s.color};"></span>
              <span>${escapeHtml(s.label)}</span>
            </div>
            <div class="font-bold">${window.formatIDR(s.value)} <span class="pct-muted">(${pct}%)</span></div>
          </div>
        `;
      }).join('');
    }
  }

  // --- Transaction Item Template ---
  /**
   * TABEL transaksi untuk halaman Pengeluaran & Pemasukan — disamakan dengan pola tabel
   * pada halaman Tabungan (kolom: Judul | Kategori | Nominal & Tanggal | Aksi), sehingga
   * seluruh transaksi tercatat dalam histori dan SETIAP baris dapat diedit/dihapus.
   * Edit memakai jalur yang sudah terbukti: openTxModal(type, tx) -> handleSaveTransaction.
   */
  renderTxTable_(containerId, rows, type) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const kepala = '<div class="table-scroll"><table class="invest-table"><thead><tr>'
      + '<th>Judul</th><th>Kategori</th><th>Nominal &amp; Tanggal</th><th style="text-align: right;">Aksi</th>'
      + '</tr></thead><tbody>';

    const daftar = Array.isArray(rows) ? rows : [];
    const isi = daftar.length === 0
      ? '<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 26px;">Belum ada transaksi tercatat.</td></tr>'
      : daftar.map(tx => {
          const id = String(tx.id || '');
          const warna = tx.type === 'income' ? 'var(--income-color)' : 'var(--expense-color)';
          const tanda = tx.type === 'income' ? '+' : '-';
          const tanggal = String(tx.date || '').slice(0, 10);
          return '<tr>'
            + '<td><div class="font-bold">' + escapeHtml(tx.title || '-') + '</div>'
            + (tx.note ? '<div class="text-xs text-muted">' + escapeHtml(tx.note) + '</div>' : '') + '</td>'
            + '<td><span class="badge" style="background: var(--bg-card-subtle); color: var(--text-secondary);">' + escapeHtml(tx.category || '-') + '</span></td>'
            + '<td><div class="font-bold" style="color: ' + warna + ';">' + tanda + ' ' + window.formatIDR(tx.amount) + '</div>'
            + '<div class="text-xs text-muted">' + escapeHtml(tanggal) + '</div></td>'
            + '<td style="text-align: right; white-space: nowrap;">'
            + '<button type="button" class="btn btn-secondary btn-sm" data-tx-action="edit" data-tx-id="' + escapeHtml(id) + '" data-tx-type="' + type + '" title="Edit transaksi">&#9998; Edit</button>'
            + '<button type="button" class="btn btn-secondary btn-sm" style="color: var(--expense-color); margin-left: 6px;" data-tx-action="delete" data-tx-id="' + escapeHtml(id) + '" title="Hapus transaksi">&#128465; Hapus</button>'
            + '</td></tr>';
        }).join('');

    container.innerHTML = kepala + isi + '</tbody></table></div>';


    // Satu listener (event delegation) untuk SEMUA baris: tidak ada handler inline sehingga
    // tidak ada masalah escaping dan tombol selalu berfungsi di desktop maupun HP.
    if (!container.dataset.txDelegated) {
      container.dataset.txDelegated = '1';
      container.addEventListener('click', (event) => {
        const tombol = event.target.closest('button[data-tx-action]');
        if (!tombol) return;
        const id = tombol.getAttribute('data-tx-id');
        const aksi = tombol.getAttribute('data-tx-action');
        if (aksi === 'edit') this.editTransactionById_(id, tombol.getAttribute('data-tx-type') || type);
        else if (aksi === 'delete') this.deleteTransaction(id);
      });
    }
  }

  /** Edit transaksi berdasarkan id (dipakai tombol Aksi pada tabel Pengeluaran/Pemasukan). */
  editTransactionById_(id, type) {
    const tx = window.financeStore.getTransactions().find(t => String(t.id) === String(id));
    if (!tx) { this.showToast('Transaksi tidak ditemukan'); return; }
    this.openTxModal(tx.type || type, tx);   // jalur edit yang sudah terbukti (tanggal asli dipertahankan)
  }

  renderTransactionItem(tx, showDelete = false) {
    const isInc = tx.type === 'income';
    /**
     * Ikon mengikuti JENIS transaksi, bukan emoji kategori: panah TURUN hijau untuk pemasukan
     * dan panah NAIK merah untuk pengeluaran — selaras kartu ringkasan dan tahan terhadap
     * masalah encoding (SVG ditulis sebagai ASCII murni). Kategori tetap tampil sebagai badge
     * di bawah judul, jadi tidak ada informasi yang hilang.
     */
    const icon = isInc
      ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>'
      : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
    const amountColor = isInc ? 'text-income' : 'text-expense';
    const sign = isInc ? '+' : '-';

    return `
      <div class="tx-item">
        <div class="tx-left">
          <div class="tx-icon-circle ${isInc ? 'is-income' : 'is-expense'}" style="background: ${isInc ? 'var(--income-subtle)' : 'var(--expense-subtle)'}">
            ${icon}
          </div>
          <div class="tx-details">
            <div class="tx-title">${escapeHtml(tx.title)}</div>
            <div class="tx-meta">
              <span class="badge ${isInc ? 'badge-income' : 'badge-expense'}">${escapeHtml(tx.category)}</span>
              <span>${escapeHtml(tx.date)}</span>
            </div>
          </div>
        </div>
        <div class="tx-right">
          <div class="tx-amount ${amountColor}">
            ${sign} ${window.formatIDR(tx.amount)}
          </div>
          ${showDelete ? `
            <button class="btn btn-secondary btn-sm" style="padding: 2px 8px; font-size: 0.72rem;" onclick="app.editTransaction('${escapeHtml(tx.id)}')">
              Edit
            </button>
            <button class="btn btn-secondary btn-sm" style="padding: 2px 8px; font-size: 0.72rem; color: var(--text-muted);" onclick="app.deleteTransaction('${escapeHtml(tx.id)}')">
              Hapus
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }

  // --- Sinkronisasi Spreadsheet ---
  /** Tanggal dari Spreadsheet bisa berupa ISO UTC; kembalikan YYYY-MM-DD WIB. */
  toIsoDate_(value) {
    if (!value) return '';
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return text.slice(0, 10);
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(parsed);
    } catch (error) {
      return text.slice(0, 10);
    }
  }

  // --- Status & antrean sinkronisasi ---
  updateSyncStatus(state) {
    const dots = document.querySelectorAll('[data-sync-dot]');
    if (!dots.length) return;

    const queueCount = window.financeStore.getSyncQueue().length;
    this.renderPendingSyncIndicator(queueCount);
    const syncing = state === 'syncing' || this.queueRunning === true;
    const offline = !navigator.onLine;

    let mode = 'ok';
    let label = 'Tersinkron';

    if (syncing) {
      mode = 'syncing';
      label = 'Menyinkronkan…';
    } else if (this.lastSyncError) {
      mode = 'error';
      label = 'Gagal sinkron: ' + this.lastSyncError + ' (' + queueCount + ' data menunggu)';
    } else if (offline) {
      mode = 'offline';
      label = queueCount > 0 ? 'Offline — ' + queueCount + ' data menunggu' : 'Offline — data tersimpan di perangkat';
    } else if (queueCount > 0) {
      mode = 'offline';
      label = queueCount + ' data menunggu sinkron';
    }

    dots.forEach(dot => {
      dot.classList.remove('is-offline', 'is-syncing', 'is-ok', 'is-error');
      dot.classList.add('is-' + mode);
      dot.title = label;
      dot.setAttribute('aria-label', 'Status sinkronisasi: ' + label);
    });
  }

  async processSyncQueue() {
    const store = window.financeStore;
    const api = window.CashflowApi;

    if (!api || !api.getToken || !api.getToken()) {
      this.updateSyncStatus();
      return { processed: 0 };
    }
    if (!navigator.onLine) {
      this.updateSyncStatus();
      return { processed: 0, offline: true };
    }
    if (this.queueRunning) return { processed: 0, busy: true };

    const queue = store.getSyncQueue();
    if (!queue.length) {
      this.updateSyncStatus();
      return { processed: 0 };
    }

    const txSignature = (row) => [
      String(row.title || '').trim().toLowerCase(),
      Math.round(Number(row.amount ?? row.amountMinor) || 0),
      this.toIsoDate_(row.date ?? row.transactionDate)
    ].join('|');

    const invSignature = (row) => [
      String(row.name || '').trim().toLowerCase(),
      Math.round(Number(row.buyPrice ?? row.buyPriceMinor) || 0),
      String(row.dateBought || '').slice(0, 10)
    ].join('|');

    this.queueRunning = true;
    this.updateSyncStatus('syncing');
    let processed = 0;
    let perluPerhatian = 0;

    try {
      const pendingTx = queue.filter(item => item.kind === 'transaction' && item.op === 'create');
      const pendingInv = queue.filter(item => item.kind === 'investment' && item.op === 'create');

      // Jumlah yang masih perlu dikirim = (jumlah di antrean) - (jumlah di server).
      /**
       * Snapshot server untuk pencocokan idempoten. Kegagalan JARINGAN di sini tidak boleh
       * melempar keluar processSyncQueue (dulu menjadi unhandled rejection saat offline):
       * diperlakukan sebagai "belum ada data server", item tetap dicoba, dan antrean
       * dipertahankan (item pertama yang gagal akan menghentikan loop pada cek jaringan).
       */
      const serverTxRows = [];
      if (pendingTx.length) {
        try {
          const snapshot = await api.get('listTransactions', { includeVoided: true });
          serverTxRows.push(...(snapshot.items || []));
        } catch (error) {
          this.lastSyncError = String((error && error.message) || 'gagal memuat snapshot server').slice(0, 120);
        }
      }

      const serverInvRows = [];
      if (pendingInv.length) {
        try {
          const snapshot = await api.get('listInvestments', { includeVoided: 'true' });
          serverInvRows.push(...(snapshot.items || []));
        } catch (error) {
          this.lastSyncError = String((error && error.message) || 'gagal memuat snapshot server').slice(0, 120);
        }
      }

      const sameTx = (row, data) =>
        (row.clientRef && (row.clientRef === data.clientRef || row.clientRef === data.queueRef)) ||
        (String(row.title || '').trim().toLowerCase() === String(data.title || '').trim().toLowerCase() &&
          Math.round(Number(row.amountMinor ?? row.amount) || 0) === Math.round(Number(data.amount) || 0) &&
          this.toIsoDate_(row.transactionDate ?? row.date) === String(data.date || '').slice(0, 10));

      const sameInv = (row, data) =>
        (row.clientRef && (row.clientRef === data.clientRef || row.clientRef === data.queueRef)) ||
        (String(row.name || '').trim().toLowerCase() === String(data.name || '').trim().toLowerCase() &&
          Math.round(Number(row.buyPriceMinor ?? row.buyPrice) || 0) === Math.round(Number(data.buyPrice) || 0) &&
          String(row.dateBought || '').slice(0, 10) === String(data.dateBought || '').slice(0, 10));

      for (const item of queue) {
        try {
          if (item.kind === 'transaction' && item.op === 'create') {
            const refMatch = serverTxRows.some(row => row.clientRef && row.clientRef === (item.clientRef || item.id));
            const fallbackMatch = Number(item.attempts || 0) > 0 && serverTxRows.some(row => !row.clientRef && sameTx(row, item.data));
            const alreadyOnServer = refMatch || fallbackMatch;
            let acknowledged = null;
            if (!alreadyOnServer) {
              const categoryId = await api.resolveCategoryId(item.data.category, item.data.type);
              window.financeStore.markSyncAttempt(item.id);
              acknowledged = await api.post('createTransaction', {
                clientRef: item.clientRef || item.id,
                type: item.data.type,
                title: item.data.title,
                amountMinor: Math.round(Number(item.data.amount) || 0),
                currency: 'IDR',
                categoryId: categoryId,
                transactionDate: item.data.date,
                wallet: item.data.wallet || '',
                note: item.data.note || ''
              });
            } else {
              // Sudah ada di server (kiriman sebelumnya berhasil): pakai baris itu.
              acknowledged = serverTxRows.find(row => row.clientRef && row.clientRef === (item.clientRef || item.id)) || null;
            }
            this.adoptAcknowledgedCreate_(store, 'transaction', item, acknowledged);
          } else if (item.kind === 'transaction' && item.op === 'update') {
          const current = await api.get('listTransactions', { includeVoided: 'true' });
          const row = (current.items || []).find(tx => tx.transactionId === item.data.id);

          /** Batch 13: bila baris target sudah tidak ada di server (dihapus manual), JANGAN dibuang
           * diam-diam; payload perubahan dipindahkan ke daftar tertunda (tetap tersimpan). */
          if (!row) {
            store.retireSyncItem(item.id, 'Baris target sudah tidak ada di server (dihapus manual)');
            continue;
          }

          if (row && row.status !== 'voided') {
            const wantedCategory = await api.resolveCategoryId(item.data.category, item.data.type);
            const sameValues =
              String(row.type || '') === String(item.data.type || '') &&
              String(row.title || '') === String(item.data.title || '') &&
              Number(row.amountMinor) === Math.round(Number(item.data.amount) || 0) &&
              String(row.categoryId || '') === String(wantedCategory || '') &&
              this.toIsoDate_(row.transactionDate) === String(item.data.date || '').slice(0, 10) &&
              String(row.wallet || '') === String(item.data.wallet || '') &&
              String(row.note || '') === String(item.data.note || '');

            if (!sameValues) {
              await api.post('updateTransaction', {
                transactionId: item.data.id,
                expectedVersion: row.version,
                type: item.data.type,
                title: item.data.title,
                amountMinor: Math.round(Number(item.data.amount) || 0),
                currency: 'IDR',
                categoryId: wantedCategory,
                transactionDate: item.data.date,
                wallet: item.data.wallet || '',
                note: item.data.note || ''
              });
            }
          }
        } else if (item.kind === 'transaction' && item.op === 'void') {
            // Wajib dipastikan ter-void di server SEBELUM item antrean dihapus.
            // Bila baris tidak ditemukan, jangan diam-diam menganggap sukses (record bisa
            // muncul kembali setelah refresh); helper mengecek ulang, dan melempar error
            // bila server belum memberi kepastian (item antrean tetap disimpan).
            await this.ensureVoidedOnServer_('listTransactions', 'voidTransaction', 'transactionId', item.data.id, item.data.clientRef);
          } else if (item.kind === 'investment' && item.op === 'create') {
            const refMatch = serverInvRows.some(row => row.clientRef && row.clientRef === (item.clientRef || item.id));
            const fallbackMatch = Number(item.attempts || 0) > 0 && serverInvRows.some(row => !row.clientRef && sameInv(row, item.data));
            const alreadyOnServer = refMatch || fallbackMatch;
            let acknowledged = null;
            if (!alreadyOnServer) {
              window.financeStore.markSyncAttempt(item.id);
              acknowledged = await api.post('createInvestment', {
                clientRef: item.clientRef || item.id,
                name: item.data.name,
                code: item.data.code,
                categoryId: 'investment-general',
                buyPriceMinor: Math.round(Number(item.data.buyPrice) || 0),
                currentPriceMinor: Math.round(Number(item.data.currentPrice ?? item.data.buyPrice) || 0),
                units: 1,
                unitName: 'rupiah',
                unitMultiplier: 1,
                dateBought: item.data.dateBought,
                notes: item.data.notes || ''
              });
            } else {
              acknowledged = serverInvRows.find(row => row.clientRef && row.clientRef === (item.clientRef || item.id)) || null;
            }
            this.adoptAcknowledgedCreate_(store, 'investment', item, acknowledged);
          } else if (item.kind === 'investment' && item.op === 'void') {
            // Idem untuk tabungan/investasi: pastikan ter-void di server dulu.
            await this.ensureVoidedOnServer_('listInvestments', 'voidInvestment', 'investmentId', item.data.id, item.data.clientRef);
          }

          // Hapus dari antrean hanya setelah server memberi acknowledgement sukses.
          store.removeSyncItem(item.id);
          processed += 1;
        } catch (error) {
          const message = error && error.message ? String(error.message) : 'tidak diketahui';
          this.lastSyncError = message.slice(0, 120);

          /**
           * Batch 13 — AKAR MASALAH "data tidak tersinkron lagi setelah baris dihapus manual":
           * sebelumnya SETIAP error langsung berhenti (break), sehingga SATU item bermasalah
           * permanen (mis. update untuk baris yang sudah dihapus dari Spreadsheet sehingga server
           * menjawab "Transaction not found.") memblokir SELURUH item di belakangnya, selamanya,
           * di semua perangkat.
           *
           * Klasifikasi:
           * - PERMANEN/moot  -> target sudah tidak ada atau aturan validasi tidak akan berubah
           *   dengan menunggu; item dipindahkan ke daftar "retired" (tetap tersimpan) lalu proses
           *   DILANJUTKAN ke item berikutnya sehingga antrean tidak macet.
           * - SEMENTARA      -> jaringan/konflik versi/kesalahan tak terduga: item DIPERTAHANKAN
           *   dan loop dihentikan agar tidak mengulang kegagalan (aman untuk offline).
           */
          /**
           * Batch 14: "version conflict" juga diperlakukan sebagai tidak dapat diselesaikan dengan
           * menunggu. Penyebab nyata di lapangan: baris diubah/dihapus manual di Spreadsheet sehingga
           * expectedVersion klien selalu tertinggal; percobaan ulang dengan versi lama TIDAK akan
           * pernah berhasil dan sebelumnya memblokir seluruh antrean (break). Payload tetap disimpan
           * pada daftar tertunda untuk pemulihan, dan server tetap menjadi sumber kebenaran.
           */
          // 'not found'/'tidak ditemukan' TIDAK permanen: pada create pesan itu berasal dari kategori
          // yang belum teresolusi dan harus dicoba ulang, bukan dibuang.
          const permanent = /voided transactions cannot be updated|does not refer to an active category|must match transaction type|transactionId is required|investmentId is required|version conflict|version tidak cocok/i.test(message);
          /**
           * BATCH 17 P0: operasi CREATE tidak boleh dipensiunkan. Kegagalan create umumnya
           * SEMENTARA (kategori belum teresolusi, jaringan, sesi belum siap). Memensiunkannya
           * membuang transaksi pengguna tanpa pernah dikirim (antrean kosong, tanpa POST).
           */
          const isCreateOp = item.op === 'create';

          /**
           * Batch 36 P0 SINKRONISASI LINTAS PERANGKAT.
           * Sebelumnya SETIAP kegagalan item menghentikan seluruh antrean (break). Akibatnya
           * satu transaksi dengan kategori yang tidak dikenal server membekukan SEMUA
           * transaksi berikutnya di perangkat itu selamanya — gejalanya persis "data baru
           * hanya muncul di perangkat yang mencatat, perangkat lain tidak menerima".
           *
           * Aturan baru:
           * - Kegagalan JARINGAN -> berhenti (jangan menghantam server saat offline/koneksi
           *   bermasalah); seluruh item tetap tersimpan untuk dicoba lagi.
           * - Item lain yang gagal -> DIPERTAHANKAN (tidak ada data hilang) tetapi TIDAK
           *   menghalangi item berikutnya; dicoba lagi pada siklus sinkronisasi berikutnya.
           * - Operasi non-create yang tidak mungkin berhasil -> dipensiunkan (seperti semula).
           */
          const gagalJaringan = typeof navigator !== 'undefined' && navigator.onLine === false
            ? true
            : /jaringan|timeout|tidak dapat menghubungi|failed to fetch|networkerror|load failed|server tidak merespons/i.test(message);

          if (gagalJaringan) {
            console.warn('[CashFlow] Antrean tertahan karena jaringan (dicoba lagi nanti):', this.lastSyncError);
            break;
          }

          if (permanent && !isCreateOp && typeof store.retireSyncItem === 'function') {
            store.retireSyncItem(item.id, message);
            console.warn('[CashFlow] Operasi tidak mungkin berhasil; dipindahkan ke daftar tertunda (tetap tersimpan):', message);
            continue;
          }

          perluPerhatian += 1;
          console.warn('[CashFlow] Item antrean perlu perhatian (item lain tetap diproses):', message);
          continue;
        }
      }
    } finally {
      this.queueRunning = false;
      // Jumlah item yang gagal diproses siklus ini (dipakai indikator agar tidak diam-diam).
      this.pendingAttention = perluPerhatian;
      if (store.getSyncQueue().length === 0) {
        this.lastSyncError = '';
        this.pendingAttention = 0;
      }
    }

    if (processed > 0) {
      try {
        await this.syncFromSpreadsheet({ silent: true });
        await store.syncInvestmentsFromApi_();
      } catch (error) {
        /* refresh gagal tidak masalah, data lokal tetap */
      }
    }

    this.updateSyncStatus();
    return { processed: processed };
  }

  /** Bentuk record Spreadsheet (amountMinor, categoryId) -> bentuk localStorage. */
  mapSpreadsheetTransactions_(items, categoryNames) {
    return (items || []).map(tx => ({
      id: tx.transactionId,
      type: tx.type,
      title: tx.title,
      amount: Number(tx.amountMinor) || 0,
      category: categoryNames.get(tx.categoryId) || tx.categoryId,
      date: this.toIsoDate_(tx.transactionDate),
      wallet: tx.wallet,
      note: tx.note,
      status: tx.status,
      version: tx.version,
      categoryId: tx.categoryId
    }));
  }

  /**
   * Ambil data transaksi terbaru dari Google Spreadsheet, timpa isi
   * localStorage, lalu render ulang dashboard.
   * Bila server tidak terjangkau, data lokal dibiarkan apa adanya.
   */
  async syncFromSpreadsheet(options = {}) {
    const api = window.CashflowApi;
    if (!api || typeof api.get !== 'function' || !api.enabled()) return null;
    if (!api.getToken()) return null;

    try {
      /**
       * AKAR MASALAH SINKRONISASI ANTAR PERANGKAT (diperbaiki):
       * Fungsi ini sebelumnya memanggil aksi 'list', sedangkan backend hanya mengenal
       * 'listTransactions' (Api.gs → default: "Unsupported action"). Akibatnya SETIAP
       * sinkronisasi — saat login, saat tab kembali aktif, dan berkala — selalu gagal,
       * lalu aplikasi diam-diam memakai data LOKAL. Tiap perangkat pun menyimpan snapshot
       * sendiri: data HP ≠ data laptop, dan penghapusan di satu perangkat tidak pernah
       * terlihat di perangkat lain.
       *
       * Kini dipakai SATU jalur tarik data yang sama (store.syncFromApi) yang sudah
       * terbukti memetakan field server dengan benar (transactionId, amountMinor, dst),
       * dan hasilnya tetap digabung dengan antrean agar pekerjaan yang belum terkirim
       * tidak hilang (mergeTransactionsWithQueue_).
       */
      const merged = await window.financeStore.syncFromApi();

      // Tabungan/investasi WAJIB ikut ditarik pada setiap sinkronisasi. Sebelumnya data
      // tabungan hanya ditarik setelah antrean selesai diproses, sehingga perangkat yang
      // tidak melakukan perubahan tidak pernah menerima tabungan terbaru dari perangkat lain.
      if (window.financeStore && typeof window.financeStore.syncInvestmentsFromApi_ === 'function') {
        await window.financeStore.syncInvestmentsFromApi_().catch(error => {
          console.warn('[CashFlow] Sinkronisasi tabungan gagal:', error && error.message);
        });
      }

      this.lastSyncError = '';
      this.updateSyncStatus();
      this.render();
      return merged;
    } catch (error) {
      // Status harus JUJUR: data lokal bukan data server.
      this.lastSyncError = error && error.message ? String(error.message).slice(0, 120) : 'sinkronisasi gagal';
      console.warn('[CashFlow] Sinkronisasi gagal, data lokal ditampilkan sementara:', this.lastSyncError);
      this.updateSyncStatus();
      if (!options.silent) {
        const notDeployed = /Unsupported action|not found|tidak dikenal/i.test(String(error.message || ''));
        this.showToast(notDeployed
          ? 'Backend GAS belum diperbarui — deploy versi baru dulu'
          : 'Gagal memuat data terbaru dari server — menampilkan data lokal');
      }
      return null;
    }
  }

  /**
   * Simpan transaksi: tulis ke localStorage lebih dulu, lalu kirim ke
   * Spreadsheet. Bila pengiriman gagal, data lokal tetap tersimpan.
   */
  async updateTransactionWithSync(id, patch) {
    const store = window.financeStore;
    const existing = store.getTransactions().find(item => String(item.id) === String(id));
    if (!existing) {
      this.showToast('Transaksi tidak ditemukan.');
      return { synced: false, error: 'not_found' };
    }

    const updated = {
      ...existing,
      type: patch.type,
      title: patch.title,
      amount: Number(patch.amount) || 0,
      category: patch.category,
      date: patch.date,
      wallet: patch.wallet || existing.wallet || 'Utama',
      note: patch.note === undefined ? existing.note : patch.note
    };

    store.saveTransactions(
      store.getTransactions().map(item => (String(item.id) === String(id) ? updated : item))
    );

    const isLocalOnly = String(id).startsWith('tx-') || String(id).startsWith('queue-');

    if (isLocalOnly) {
      // Belum pernah terkirim: cukup perbarui isi antrean create.
      const queue = store.getSyncQueue().map(item => {
        if (item.kind === 'transaction' && item.op === 'create' && String(item.data.id) === String(id)) {
          return { ...item, data: { ...item.data, ...updated } };
        }
        return item;
      });
      store.saveSyncQueue(queue);
      return { synced: !navigator.onLine ? false : true, localOnly: true };
    }

    store.enqueueSync('transaction', 'update', {
      id: id,
      version: existing.version,
      type: updated.type,
      title: updated.title,
      amount: updated.amount,
      category: updated.category,
      date: updated.date,
      wallet: updated.wallet,
      note: updated.note
    });
    this.updateSyncStatus();

    await this.processSyncQueue();
    const stillPending = store.getSyncQueue().some(item =>
      item.kind === 'transaction' && item.op === 'update' && String(item.data.id) === String(id)
    );
    return { synced: !stillPending };
  }

  async saveTransactionWithSync(tx) {
    // BATCH 17 P0: SATU identitas untuk satu transaksi logis. clientRef dibuat sekali di sini,
    // disimpan pada baris lokal, dan dipakai ulang oleh antrean -> server dapat mengenali
    // kiriman ulang sebagai transaksi yang sama (idempoten) sehingga tidak ada baris ganda.
    const clientRef = tx.clientRef || ('cr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10));
    const localTx = {
      id: 'tx-' + Date.now(),
      clientRef: clientRef,
      type: tx.type,
      title: tx.title,
      amount: parseFloat(tx.amount) || 0,
      category: tx.category,
      date: tx.date || this.todayLocalIso_(),
      wallet: tx.wallet || 'Utama',
      note: tx.note || ''
    };

    window.financeStore.saveTransactions([localTx, ...window.financeStore.getTransactions()]);
    window.financeStore.enqueueSync('transaction', 'create', localTx);
    this.updateSyncStatus();

    const result = await this.processSyncQueue();
    const stillPending = window.financeStore.getSyncQueue().some(item =>
      item.kind === 'transaction' && item.op === 'create' && item.data.id === localTx.id
    );

    if (stillPending) {
      return { synced: false, offline: !navigator.onLine, processed: result.processed };
    }
    return { synced: true, processed: result.processed };
  }

  /**
   * Setelah server MENGUKUHUI sebuah create, identitas server harus langsung dipakai
   * pada baris lokal. Bila baris lokal sudah dihapus pengguna saat pengiriman masih
   * berjalan, server TETAP sudah memiliki baris tersebut — karena itu hapus wajib
   * dipastikan ter-void di server, bukan hanya di perangkat ini.
   */
  adoptAcknowledgedCreate_(store, kind, item, acknowledged) {
    if (!store || typeof store.adoptServerRecord_ !== 'function') return;
    const serverId = acknowledged && (acknowledged.transactionId || acknowledged.investmentId);
    if (!serverId) return;

    const status = store.adoptServerRecord_(kind, item.data.id, acknowledged);
    if (status !== 'missing') return;

    store.enqueueSync(kind, 'void', {
      id: String(serverId),
      version: acknowledged.version,
      clientRef: acknowledged.clientRef || item.clientRef || ''
    });
  }

  /**
   * Cari baris di server (termasuk yang sudah voided) untuk memastikan status void.
   * Mengembalikan null bila baris benar-benar tidak ada di server.
   */
  async findServerRowForVoid_(action, idField, id, clientRef) {
    const api = window.CashflowApi;
    const result = await api.get(action, { includeVoided: 'true' });
    const items = (result && result.items) || [];
    const langsung = items.find(row => String(row[idField]) === String(id));
    if (langsung) return langsung;
    // Fallback: kenali baris server lewat clientRef, untuk id lokal ('tx-…'/'inv-…') yang
    // belum sempat memakai identitas server (mis. tarikan setelah create gagal).
    const ref = String(clientRef || '');
    if (!ref) return null;
    return items.find(row => String(row.clientRef || '') === ref) || null;
  }

  /**
   * Pastikan sebuah record benar-benar ter-void di server.
   * - Baris ditemukan & masih aktif  -> POST void (dengan expectedVersion).
   * - Konflik versi (perangkat lain sempat mengubah) -> ulangi void TANPA expectedVersion,
   *   karena niat pengguna adalah menghapus; void bersifat idempoten di backend.
   * - Baris tidak ditemukan -> baca ulang sekali; bila tetap tidak ada, memang tidak ada
   *   yang perlu di-void. Kepastian ini penting: item antrean hanya boleh dihapus setelah
   *   status server jelas, agar record yang dihapus tidak muncul kembali setelah refresh.
   */
  async ensureVoidedOnServer_(action, voidAction, idField, id, clientRef) {
    const api = window.CashflowApi;
    let row = await this.findServerRowForVoid_(action, idField, id, clientRef);
    if (!row) row = await this.findServerRowForVoid_(action, idField, id, clientRef); // hindari hasil pembacaan transien
    if (!row) return { ok: true, reason: 'not-found' };
    if (row.status === 'voided') return { ok: true, reason: 'already-voided' };

    const payload = {};
    // Pakai id SERVER yang ditemukan (bisa berbeda dari id lokal bila cocok lewat clientRef).
    payload[idField] = row[idField] || id;
    try {
      await api.post(voidAction, { ...payload, expectedVersion: row.version });
      return { ok: true, reason: 'voided' };
    } catch (error) {
      const message = String((error && error.message) || '');
      if (/version|konflik|conflict/i.test(message)) {
        await api.post(voidAction, payload);
        return { ok: true, reason: 'voided-without-version' };
      }
      throw error;
    }
  }

  async deleteTransaction(id) {
    if (!confirm('Hapus transaksi ini?')) return;

    const current = window.financeStore.getTransactions().find(item => item.id === id);
    // AUDIT: catat bukti hapus supaya salinan lokal (perangkat ini maupun setelah restore)
    // tidak muncul kembali, tanpa membuang data yang belum tersinkron.
    if (window.financeStore && typeof window.financeStore.recordVoided_ === 'function') {
      window.financeStore.recordVoided_(current || { id: id });
    }
    window.financeStore.saveTransactions(
      window.financeStore.getTransactions().filter(item => item.id !== id)
    );

    // Hanya record yang berasal dari server yang perlu di-void di server.
    const isRemote = current && !String(id).startsWith('tx-') && !String(id).startsWith('queue-');
    if (isRemote) {
      window.financeStore.enqueueSync('transaction', 'void', { id: id, version: current.version, clientRef: current.clientRef || '' });
      this.updateSyncStatus();
      await this.processSyncQueue();

      // Jangan mengklaim sukses bila void masih tertahan di antrean (belum diakui server).
      const stillQueued = window.financeStore.getSyncQueue().some(entry =>
        entry.kind === 'transaction' && entry.op === 'void' && String(entry.data.id) === String(id)
      );
      if (stillQueued) {
        this.showToast('Dihapus lokal — belum terkonfirmasi server, akan dicoba lagi');
        this.render();
        return;
      }
    } else if (current && window.financeStore && typeof window.financeStore.cancelPendingCreate === 'function') {
      // Transaksi offline yang belum pernah diakui server harus dibatalkan,
      // bukan dibiarkan sebagai create yang nanti muncul kembali saat online.
      window.financeStore.cancelPendingCreate(id, 'Transaksi dihapus sebelum sinkronisasi create');
    }

    this.showToast('Transaksi dihapus');
    this.render();
  }

  // --- Transaction Modal & Form ---
  openTxModal(type = 'expense', txToEdit = null) {
    this.txSubmitting = false; // BATCH 17: buka modal = mulai pengiriman baru
    this.editingTxId = txToEdit ? txToEdit.id : null;
    this.setTxModalType(type);

    const dateInput = document.getElementById('tx-input-date');
    const amountInput = document.getElementById('tx-input-amount');
    const titleInput = document.getElementById('tx-input-title');
    const categoryInput = document.getElementById('tx-input-category');

    if (txToEdit) {
      if (dateInput) dateInput.value = String(txToEdit.date || '').slice(0, 10);
      if (amountInput) amountInput.value = Number(txToEdit.amount) || 0;
      if (titleInput) titleInput.value = txToEdit.title || '';
      if (categoryInput) {
        if (txToEdit.category && !Array.from(categoryInput.options).some(opt => opt.value === txToEdit.category)) {
          const extra = document.createElement('option');
          extra.value = txToEdit.category;
          extra.textContent = txToEdit.category;
          categoryInput.appendChild(extra);
        }
        categoryInput.value = txToEdit.category || categoryInput.value;
      }
      if (amountInput) this.updateAmountPreview(amountInput.value);
    } else {
      if (dateInput) dateInput.value = this.todayLocalIso_(); // Batch 16: tanggal lokal, hanya untuk record BARU
      if (amountInput) amountInput.value = '';
      if (titleInput) titleInput.value = '';
      const preview = document.getElementById('tx-amount-preview');
      if (preview) preview.style.display = 'none';
    }

    document.getElementById('tx-modal').classList.add('active');
    setTimeout(() => {
      document.getElementById('tx-input-amount')?.focus();
    }, 100);
  }

  editTransaction(id) {
    const tx = window.financeStore.getTransactions().find(item => String(item.id) === String(id));
    if (!tx) {
      this.showToast('Transaksi tidak ditemukan.');
      return;
    }
    this.openTxModal(tx.type, tx);
  }

  closeTxModal() {
    // BATCH 17: JANGAN melepas penjaga di sini - penutupan modal terjadi saat penyimpanan
    // masih berjalan (klik cepat), sehingga penjaga akan bocor dan menghasilkan baris ganda.
    this.editingTxId = null;
    document.getElementById('tx-modal').classList.remove('active');
    document.getElementById('tx-form').reset();
    const preview = document.getElementById('tx-amount-preview');
    if (preview) preview.style.display = 'none';
  }

  setTxModalType(type) {
    const typeInput = document.getElementById('tx-input-type');
    const submitBtn = document.getElementById('tx-submit-btn');
    const titleEl = document.getElementById('tx-modal-title');
    const titleInput = document.getElementById('tx-input-title');
    const editing = Boolean(this.editingTxId);

    if (typeInput) typeInput.value = type;
    if (type === 'expense') {
      if (submitBtn) {
        submitBtn.className = 'btn btn-rp-keluar';
        submitBtn.textContent = editing ? 'Simpan Perubahan' : 'Simpan Rp Keluar';
      }
      if (titleEl) titleEl.textContent = editing ? 'Edit Transaksi' : 'Catat Rp Keluar';
      if (titleInput) titleInput.placeholder = 'Contoh: Makan Siang Nasi Padang';
      this.populateCategoryOptions('expense');
    } else {
      if (submitBtn) {
        submitBtn.className = 'btn btn-rp-masuk';
        submitBtn.textContent = editing ? 'Simpan Perubahan' : 'Simpan Rp Masuk';
      }
      if (titleEl) titleEl.textContent = editing ? 'Edit Transaksi' : 'Catat Rp Masuk';
      if (titleInput) titleInput.placeholder = 'Contoh: Gaji Bulanan / Freelance';
      this.populateCategoryOptions('income');
    }
  }

  appendZeros(zeros = '000') {
    const input = document.getElementById('tx-input-amount');
    if (!input) return;
    let val = String(input.value || '').trim();
    if (!val || val === '0') {
      val = '1' + zeros;
    } else {
      val = val + zeros;
    }
    input.value = val;
    this.updateAmountPreview(val);
    input.focus?.();
  }

  addAmount(amount) {
    const input = document.getElementById('tx-input-amount');
    if (!input) return;
    const current = parseFloat(input.value) || 0;
    const newVal = current + amount;
    input.value = newVal;
    this.updateAmountPreview(newVal);
    input.focus?.();
  }

  clearAmount() {
    const input = document.getElementById('tx-input-amount');
    if (!input) return;
    input.value = '';
    this.updateAmountPreview('');
    input.focus?.();
  }

  populateCategoryOptions(type) {
    const select = document.getElementById('tx-input-category');
    if (!select) return;
    const cats = type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
    select.innerHTML = cats.map(c => `<option value="${c}">${c}</option>`).join('');
  }

  handleSaveTransaction(e) {
    e.preventDefault();
    // BATCH 17 P0: penjaga pengiriman ganda (klik cepat / Enter bersamaan) supaya satu
    // pengiriman tidak memproses transaksi yang sama lebih dari sekali.
    if (this.txSubmitting) { return; }
    this.txSubmitting = true;
    // Pengaman: penjaga TIDAK BOLEH macet. Bila promise tidak selesai (kasus langka),
    // penjaga dilepas otomatis setelah 8 detik agar pengguna tidak terkunci.
    setTimeout(() => { this.txSubmitting = false; }, 8000);
    const release = () => { this.txSubmitting = false; };
    const type = document.getElementById('tx-input-type')?.value || 'expense';
    const amount = parseFloat(document.getElementById('tx-input-amount')?.value);
    const title = document.getElementById('tx-input-title')?.value.trim();
    const category = document.getElementById('tx-input-category')?.value || 'Lain-lain';
    const date = document.getElementById('tx-input-date')?.value || this.todayLocalIso_();

    if (!amount || amount <= 0 || !title) {
      alert('Mohon isi nominal dan keterangan transaksi dengan benar.');
      release();
      return;
    }

    const payload = { type, amount, title, category, wallet: 'Utama', date, note: '' };

    if (this.editingTxId) {
      const editedId = this.editingTxId;
      this.closeTxModal();
      this.updateTransactionWithSync(editedId, payload).then(result => {
        release(); // BATCH 17: penjaga dilepas pada jalur SUKSES
        release();
        this.showToast(result && result.error
          ? 'Gagal menyimpan perubahan: ' + result.error
          : (result && result.synced === false
            ? 'Perubahan tersimpan lokal, menunggu sinkron'
            : 'Perubahan berhasil disimpan'));
      }).catch((error) => { release(); console.warn("[CashFlow] gagal menyimpan transaksi:", error && error.message); });
      return;
    }

    const successMessage = type === 'expense'
      ? 'Rp Keluar berhasil dicatat!'
      : 'Rp Masuk berhasil ditambahkan!';

    this.saveTransactionWithSync(payload).then(result => {
      release(); // BATCH 17: penjaga dilepas pada jalur SUKSES
      this.showToast(result && result.synced === false
        ? successMessage + ' (lokal, belum sinkron)'
        : successMessage);
    }).catch((error) => { release(); console.warn("[CashFlow] gagal menyimpan transaksi:", error && error.message); });

    this.closeTxModal();
  }

  // --- Investment Modal & Form (Rp Nabung) ---
  openInvestModal() {
    const dateInput = document.getElementById('invest-input-date');
    if (dateInput) dateInput.value = this.todayLocalIso_(); // Batch 16: tanggal lokal untuk record BARU
    
    const buyPriceInput = document.getElementById('invest-input-buyprice');
    if (buyPriceInput) buyPriceInput.value = '';
    
    const preview = document.getElementById('invest-buyprice-preview');
    if (preview) preview.style.display = 'none';

    const capPreview = document.getElementById('invest-capital-preview');
    if (capPreview) capPreview.style.display = 'none';

    const categorySelect = document.getElementById('invest-input-category');
    if (categorySelect) categorySelect.value = 'Dana Darurat';

    this.handleInvestCategoryChange('Dana Darurat');
    document.getElementById('invest-modal').classList.add('active');
    setTimeout(() => {
      document.getElementById('invest-input-buyprice')?.focus();
    }, 100);
  }

  closeInvestModal() {
    document.getElementById('invest-modal').classList.remove('active');
    document.getElementById('invest-form').reset();
    const preview = document.getElementById('invest-buyprice-preview');
    if (preview) preview.style.display = 'none';
    const capPreview = document.getElementById('invest-capital-preview');
    if (capPreview) capPreview.style.display = 'none';
  }

  handleInvestCategoryChange(cat) {
    const buyPriceLabel = document.getElementById('invest-label-buyprice');
    if (!buyPriceLabel) return;

    const labels = {
      'Dana Darurat': 'Nominal Dana Darurat (Rp) *',
      'Saham': 'Nilai Investasi Saham (Rp) *',
      'Reksadana': 'Nilai Reksa Dana (Rp) *',
      'Emas': 'Nilai Emas (Rp) *',
      'Kripto': 'Nilai Aset Kripto (Rp) *',
      'Obligasi': 'Nilai Obligasi / SBN (Rp) *'
    };
    buyPriceLabel.textContent = labels[cat] || 'Nominal Aset (Rp) *';
    this.updateInvestPreview();
  }

  updateInvestAmountPreview(val) {
    const preview = document.getElementById('invest-buyprice-preview');
    const num = parseFloat(val);
    if (preview) {
      if (!isNaN(num) && num > 0) {
        preview.style.display = 'block';
        preview.textContent = `Terbaca: ${window.formatIDR(num)}`;
      } else {
        preview.style.display = 'none';
      }
    }
    this.updateInvestPreview();
  }

  appendInvestZeros(zeros = '000') {
    const input = document.getElementById('invest-input-buyprice');
    if (!input) return;
    let val = String(input.value || '').trim();
    if (!val || val === '0') {
      val = '1' + zeros;
    } else {
      val = val + zeros;
    }
    input.value = val;
    this.updateInvestAmountPreview(val);
    input.focus?.();
  }

  addInvestAmount(amount) {
    const input = document.getElementById('invest-input-buyprice');
    if (!input) return;
    const current = parseFloat(input.value) || 0;
    const newVal = current + amount;
    input.value = newVal;
    this.updateInvestAmountPreview(newVal);
    input.focus?.();
  }

  clearInvestAmount() {
    const input = document.getElementById('invest-input-buyprice');
    if (!input) return;
    input.value = '';
    this.updateInvestAmountPreview('');
    input.focus?.();
  }

  handleSaveInvestment(e) {
    e.preventDefault();
    const category = document.getElementById('invest-input-category')?.value || 'Dana Darurat';
    const buyPrice = parseFloat(document.getElementById('invest-input-buyprice')?.value);
    const dateBought = document.getElementById('invest-input-date')?.value || this.todayLocalIso_();
    const notes = document.getElementById('invest-input-notes')?.value.trim() || '';

    if (!buyPrice || buyPrice <= 0) {
      alert('Mohon masukkan Harga Beli yang valid.');
      return;
    }

    const defaultCodes = {
      'Dana Darurat': 'DARURAT',
      'Saham': 'SAHAM',
      'Reksadana': 'REKSA',
      'Emas': 'EMAS',
      'Kripto': 'KRIPTO',
      'Obligasi': 'SBN'
    };

    const code = defaultCodes[category] || category.substring(0, 4).toUpperCase();
    const name = notes ? category + ' (' + notes + ')' : 'Tabungan ' + category;
    const localId = 'inv-' + Date.now();

    const investment = {
      id: localId,
      category: category,
      name: name,
      code: code,
      units: 1,
      unitName: 'rupiah',
      buyPrice: buyPrice,
      currentPrice: buyPrice,
      dateBought: dateBought,
      notes: notes
    };

    // 1) localStorage dulu (data utama di layar)
    window.financeStore.saveInvestments([
      { ...investment, status: 'active' },
      ...window.financeStore.getInvestments()
    ]);

    // 2) masukkan ke antrean sinkronisasi
    window.financeStore.enqueueSync('investment', 'create', investment);
    this.closeInvestModal();
    this.updateSyncStatus();

    // 3) kirim sekarang bila memungkinkan
    this.processSyncQueue().then(result => {
      if (result && result.processed > 0) {
        this.showToast('Rp Nabung berhasil dicatat!');
      } else if (!navigator.onLine) {
        this.showToast('Rp Nabung tersimpan di perangkat, akan dikirim saat online');
      } else {
        this.showToast('Rp Nabung tersimpan lokal, menunggu sinkron');
      }
    });
  }

  // --- Settings & Backup ---
  populateSettingsForm() {
    const s = window.financeStore.getSettings();
    const dailyInput = document.getElementById('setting-daily-budget');
    const monthlyInput = document.getElementById('setting-monthly-budget');
    // FIX batas belanja: nilai 0 adalah nilai SAH (profil baru). Sebelumnya fallback "|| 200000"
    // membuat batas Rp 0 tampak Rp 200.000 dan berisiko menimpa anggaran pengguna saat disimpan.
    if (dailyInput) dailyInput.value = (s.dailyBudget === undefined || s.dailyBudget === null) ? 0 : Number(s.dailyBudget);
    if (monthlyInput) monthlyInput.value = (s.monthlyBudget === undefined || s.monthlyBudget === null) ? 0 : Number(s.monthlyBudget);
  }

  saveBudgetSettings() {
    const dailyValue = parseFloat(document.getElementById('setting-daily-budget').value);
    const monthlyValue = parseFloat(document.getElementById('setting-monthly-budget').value);
    const daily = Number.isFinite(dailyValue) && dailyValue >= 0 ? dailyValue : 200000;
    const monthly = Number.isFinite(monthlyValue) && monthlyValue >= 0 ? monthlyValue : 5000000;
    const current = window.financeStore.getSettings();

    window.financeStore.saveSettings({
      ...current,
      dailyBudget: daily,
      monthlyBudget: monthly
    });

    this.showToast('Pengaturan batas anggaran disimpan');
  }

  exportCSV() {
    const csv = window.financeStore.exportCSV();
    // BOM agar Excel membaca UTF-8 dengan benar.
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');

    let username = 'Pengguna';
    try {
      const session = JSON.parse(sessionStorage.getItem('cashflow_session_v1') || 'null');
      if (session && session.username) username = String(session.username);
    } catch (error) {
      /* biarkan nama default */
    }

    const safeName = username.replace(/[^\w.-]+/g, '') || 'Pengguna';
    const now = new Date();
    const stamp = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')
    ].join('-');

    a.href = url;
    a.download = 'Cashflow_' + safeName + '-Transaksi_' + stamp + '.csv';
    a.click();
    URL.revokeObjectURL(url);
    this.showToast('File CSV berhasil diunduh');
  }

  exportJSON() {
    const jsonStr = window.financeStore.exportJSON();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cashflow-backup-${(window.financeStore && window.financeStore.todayLocalIso_ ? window.financeStore.todayLocalIso_() : new Date().toISOString().split('T')[0])}.json`;
    a.click();
    this.showToast('File Backup JSON berhasil diunduh');
  }

  importJSON(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      const preflight = window.financeStore.validateBackup(e.target.result);
      if (!preflight.valid) {
        this.showToast('Backup tidak valid: ' + preflight.error);
        return;
      }

      const summary = preflight.summary;
      const ok = confirm(
        'Pulihkan backup ini ke perangkat?\n\n' +
        'Transaksi: ' + summary.transactions + '\n' +
        'Investasi: ' + summary.investments + '\n' +
        'Tanggal export: ' + (summary.exportDate || '-') + '\n\n' +
        'Data lokal saat ini akan DIGANTI, lalu data baru dijadwalkan sinkron ke Spreadsheet.'
      );
      if (!ok) return;

      const result = window.financeStore.restoreBackup(e.target.result);
      if (result.success) {
        this.showToast('Backup dipulihkan: ' + result.restored.transactions + ' transaksi, ' + result.restored.investments + ' investasi (' + result.queued + ' diantrekan)');
        this.render();
        this.processSyncQueue();
      } else {
        this.showToast('Gagal memulihkan backup: ' + result.error);
      }
    };
    reader.readAsText(file);
    event.target.value = '';
  }

  clearRealData() {
    if (confirm('Kosongkan semua data transaksi dan investasi contoh agar Anda bisa mulai mencatat data keuangan pribadi dari nol?')) {
      window.financeStore.clearAllData();
      this.render();
      this.showToast('Data berhasil dikosongkan. Siap digunakan!');
    }
  }

  async resetDemoData() {
    if (!window.CashflowApi || !window.CashflowApi.getToken()) {
      this.showToast('Silakan masuk terlebih dahulu untuk memuat data dari Spreadsheet');
      return;
    }
    // Batch 14: kirim antrean lebih dulu, lalu tarik data. Sebelumnya tombol ini HANYA
    // menarik data sehingga item yang menunggu tidak pernah terkirim dan hitungan pending
    // tidak pernah turun meski tombol ditekan (penyebab "data lokal tidak tersinkron").
    const before = window.financeStore.getSyncQueue().length;
    try {
      await this.processSyncQueue();
    } catch (error) {
      console.warn('[CashFlow] Pengiriman antrean dari tombol muat ulang gagal:', error && error.message);
    }
    const after = window.financeStore.getSyncQueue().length;
    const sent = Math.max(0, before - after);

    const data = await this.syncFromSpreadsheet();
    if (data) {
      this.populateSettingsForm();
      this.renderPendingSyncIndicator(after);
      if (after > 0) {
        const retiredCount = (() => { try { return JSON.parse(localStorage.getItem("cf.syncRetired.v1") || "[]").length; } catch (e) { return 0; } })();
        const reason = this.lastSyncError ? (" (" + this.lastSyncError + ")") : "";
        this.showToast(sent + " data terkirim, " + after + " masih menunggu" + reason + (retiredCount ? "; " + retiredCount + " perlu tindakan" : ""));
      } else if (sent > 0) {
        this.showToast(sent + " data berhasil dikirim ke server");
      } else {
        this.showToast('Data terbaru dari Spreadsheet berhasil dimuat');
      }
    } else {
      this.showToast('Gagal memuat data dari Spreadsheet');
    }
  }

  // --- Toast Notification ---
  showToast(message) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = 'toast';
    const toastIcon = document.createElement('span');
    toastIcon.textContent = '✓';
    const toastText = document.createElement('span');
    toastText.textContent = String(message === null || message === undefined ? '' : message);
    toast.appendChild(toastIcon);
    toast.appendChild(toastText);
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => toast.remove(), 250);
    }, 2500);
  }
}

// Global App Instance
try {
  window.app = new FinApp();
} catch (e) {
  console.error('Failed to create FinApp instance:', e);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    if (!window.app) {
      window.app = new FinApp();
    }
  });
}
// Keep delete available in the dashboard's recent transaction activity.
// The existing renderer remains reusable for views that explicitly hide it.
(() => {
  const renderTransactionItem = FinApp.prototype.renderTransactionItem;
  FinApp.prototype.renderTransactionItem = function (tx, showDelete) {
    return renderTransactionItem.call(this, tx, showDelete === true);
  };
  if (window.app) window.app.renderDashboard();
})();
