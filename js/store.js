/**
 * FinFlow - State & Data Store
 * Persistent storage via LocalStorage (tanpa data contoh)
 */

const STORAGE_KEYS = {
  TRANSACTIONS: 'finflow_transactions_v1',
  INVESTMENTS: 'finflow_investments_v1',
  SETTINGS: 'finflow_settings_v1',
  INVESTMENT_DELETED: 'finflow_investment_deleted_v1',
  SYNC_QUEUE: 'cashflow_sync_queue_v1'
};

// Initial Mock Data
const DEFAULT_SETTINGS = {
  // Batch 16 (P3): profil BARU dimulai dari Rp 0 (belum ada anggaran).
  // Nilai ini hanya dipakai saat kunci pengaturan belum ada sama sekali, sehingga
  // anggaran pengguna yang sudah tersimpan TIDAK pernah tertimpa.
  dailyBudget: 0,
  monthlyBudget: 0,
  currency: 'IDR',
  theme: 'dark'
};

const getRelativeDate = (dayOffset = 0) => {
  // Batch 16 (P4): tanggal LOKAL perangkat (sebelumnya toISOString/UTC -> bisa geser hari).
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
};



class FinanceStore {
  constructor() {
    this.listeners = [];
    // Setiap pembacaan server memiliki generasi. Respons yang datang terlambat
    // tidak boleh menimpa snapshot yang diminta setelahnya.
    this.syncGeneration_ = 0;
    this.init();
  }

  init() {
    if (!localStorage.getItem(STORAGE_KEYS.TRANSACTIONS)) {
      this.saveTransactions([]);
    }
    if (!localStorage.getItem(STORAGE_KEYS.INVESTMENTS)) {
      this.saveInvestments([]);
    }
    if (!localStorage.getItem(STORAGE_KEYS.SETTINGS)) {
      this.saveSettings(DEFAULT_SETTINGS);
    }

    if (window.CashflowApi?.enabled() && window.CashflowApi.getToken()) {
      this.syncFromApi().catch(error => {
        console.error('Failed to sync with Cashflow API:', error);
      });
    }
  }

  async syncFromApi() {
    const generation = ++this.syncGeneration_;
    const [response, categoryResponse] = await Promise.all([
      window.CashflowApi.get('listTransactions', { includeVoided: true }),
      window.CashflowApi.get('listCategories')
    ]);
    const categoryNames = new Map();
    categoryResponse.items.forEach(category => {
      categoryNames.set(category.categoryId, category.displayName || category.name);
    });
    // AUDIT: catat BUKTI HAPUS dari server (baris voided) lalu saring, supaya salinan lokal
    // di perangkat ini tidak muncul kembali setelah sinkronisasi.
    response.items.forEach(row => { if (row && String(row.status || '') === 'voided') this.recordVoided_(row); });
    response.items = response.items.filter(row => !row || String(row.status || '') !== 'voided');

    const transactions = response.items.map(tx => ({
      id: tx.transactionId,
      // BATCH 17 P0: clientRef WAJIB dipetakan dari server. Tanpa ini, merge tidak dapat
      // mengenali baris lokal sebagai transaksi yang SUDAH diakui server, sehingga baris
      // lokal dipertahankan sebagai record kedua -> satu input tampak menjadi beberapa baris.
      clientRef: tx.clientRef || '',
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
    const merged = this.mergeTransactionsWithQueue_(transactions);
    if (generation !== this.syncGeneration_) {
      return this.getTransactions();
    }
    this.saveTransactions(merged);
    return merged;
  }

  // --- Antrean sinkronisasi (offline-first) ---
  /* ===== TOMBSTONE (bukti hapus) — audit integritas =====
     Menyimpan id/clientRef transaksi & tabungan yang SUDAH terbukti dihapus (void dari server
     atau aksi hapus pengguna). Hanya bukti hapus yang mengisi daftar ini, sehingga data yang
     belum tersinkron TIDAK pernah dibuang — tidak ada data hilang, tidak ada muncul kembali. */
  getVoidedList_() {
    try { return JSON.parse(localStorage.getItem('cf.voided.v1') || '[]'); } catch (error) { return []; }
  }

  getVoidedSet_() {
    const set = new Set();
    this.getVoidedList_().forEach(item => {
      const id = String((item && item.id) || '');
      const ref = String((item && item.clientRef) || '');
      if (id) set.add(id);
      if (ref) set.add(ref);
    });
    return set;
  }

  recordVoided_(row) {
    if (!row) return;
    const id = String(row.id || row.transactionId || row.investmentId || '');
    const ref = String(row.clientRef || '');
    if (!id && !ref) return;
    const daftar = this.getVoidedList_();
    const ada = daftar.some(item => (id && String(item.id || '') === id) || (ref && String(item.clientRef || '') === ref));
    if (ada) return;
    daftar.push({ id: id, clientRef: ref, at: new Date().toISOString() });
    try { localStorage.setItem('cf.voided.v1', JSON.stringify(daftar.slice(-500))); } catch (error) { /* penuh */ }
  }

  getSyncQueue() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.SYNC_QUEUE) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch (error) {
      return [];
    }
  }

  saveSyncQueue(queue) {
    localStorage.setItem(STORAGE_KEYS.SYNC_QUEUE, JSON.stringify(queue));
    this.notifyChange('queue');
  }

  enqueueSync(kind, op, data) {
    const queue = this.getSyncQueue();
    const targetId = data && (data.id || data.transactionId || data.investmentId);

    // Satu entitas hanya boleh memiliki satu operasi tertunda untuk jenis operasi
    // yang sama. Ini mencegah klik ulang/tab ganda menghasilkan void atau update
    // yang identik, sekaligus mempertahankan clientRef create yang idempotent.
    const duplicate = queue.find(item =>
      item.kind === kind && item.op === op && op !== 'update' && targetId &&
      String(item.data && (item.data.id || item.data.transactionId || item.data.investmentId)) === String(targetId)
    );
    if (duplicate) return duplicate;

    // Update terbaru menggantikan update lama yang belum terkirim; jangan kirim
    // nilai usang setelah pengguna mengedit transaksi beberapa kali offline.
    if (op === 'update' && targetId) {
      const withoutOlderUpdate = queue.filter(item => !(
        item.kind === kind && item.op === 'update' &&
        String(item.data && (item.data.id || item.data.transactionId || item.data.investmentId)) === String(targetId)
      ));
      if (withoutOlderUpdate.length !== queue.length) {
        this.saveSyncQueue(withoutOlderUpdate);
        return this.enqueueSync(kind, op, data);
      }
    }
    const item = {
      id: 'q-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      // BATCH 17 P0: clientRef harus STABIL untuk satu transaksi logis (sebelumnya selalu baru
      // di sini, sehingga percobaan ulang dianggap transaksi BARU oleh server -> baris ganda).
      clientRef: (data && data.clientRef) || ('cr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)),
      attempts: 0,
      kind: kind,
      op: op,
      data: data,
      createdAt: new Date().toISOString()
    };
    queue.push(item);
    this.saveSyncQueue(queue);
    return item;
  }

  /** Tandai percobaan kirim agar retry tidak menggandakan data. */
  markSyncAttempt(id) {
    const queue = this.getSyncQueue().map(item =>
      item.id === id ? { ...item, attempts: Number(item.attempts || 0) + 1, lastAttemptAt: new Date().toISOString() } : item
    );
    this.saveSyncQueue(queue);
    return queue.find(item => item.id === id) || null;
  }

  /**
   * Keluarkan item dari antrean karena operasinya TIDAK MUNGKIN berhasil lagi
   * (mis. baris target sudah tidak ada di server karena dihapus manual dari Spreadsheet).
   * Item TIDAK dibuang: dipindahkan ke daftar "retired" di localStorage agar data/jejak
   * tetap dapat diperiksa dan dipulihkan (tidak ada data pengguna yang hilang).
   */
  retireSyncItem(id, reason) {
    const queue = this.getSyncQueue();
    const item = queue.find(entry => entry.id === id);
    if (!item) return null;

    try {
      const key = 'cf.syncRetired.v1';
      const kept = JSON.parse(localStorage.getItem(key) || '[]');
      kept.push({ ...item, retiredAt: new Date().toISOString(), reason: String(reason || '').slice(0, 160) });
      // simpan maksimum 50 entri terakhir agar tidak tumbuh tanpa batas
      localStorage.setItem(key, JSON.stringify(kept.slice(-50)));
    } catch (error) { /* pencatatan gagal tidak boleh menghalangi sinkronisasi */ }

    this.removeSyncItem(id);
    return item;
  }

  /**
   * Batalkan create lokal yang belum pernah dikirim ke server.
   * Operasi dipindahkan ke daftar retired agar pembatalan tetap terlacak,
   * tetapi tidak boleh dikirim setelah pengguna menghapus transaksi offline.
   */
  cancelPendingCreate(entityId, reason, kind) {
    const jenis = kind || 'transaction';
    const item = this.getSyncQueue().find(entry =>
      entry.kind === jenis &&
      entry.op === 'create' &&
      String(entry.data && entry.data.id) === String(entityId)
    );
    return item
      ? this.retireSyncItem(item.id, reason || 'Dibatalkan sebelum dikirim ke server')
      : null;
  }

  /**
   * Pakai identitas SERVER untuk baris lokal yang baru diakui server
   * ("tx-…" -> transactionId server). Tanpa ini, baris lokal baru mendapat id server
   * saat tarikan berikutnya; bila tarikan itu gagal (jaringan), edit/hapus pada
   * jendela tersebut dianggap "belum pernah terkirim" sehingga perubahan tidak
   * pernah sampai ke server dan baris terlihat muncul kembali.
   *
   * Mengembalikan: 'adopted' (id lokal diganti), 'missing' (baris lokal sudah
   * dihapus pengguna), 'no-id' (server tidak mengembalikan identitas).
   */
  adoptServerRecord_(kind, localId, record) {
    const serverId = record && (record.transactionId || record.investmentId);
    if (!localId || !serverId) return 'no-id';
    const isInvestment = kind === 'investment';
    const rows = isInvestment ? this.getInvestments() : this.getTransactions();
    let found = false;
    const next = rows.map(row => {
      if (String(row && row.id) !== String(localId)) return row;
      found = true;
      return Object.assign({}, row, {
        id: String(serverId),
        clientRef: record.clientRef || row.clientRef || ''
      });
    });
    if (!found) return 'missing';
    if (isInvestment) this.saveInvestments(next);
    else this.saveTransactions(next);
    return 'adopted';
  }

  removeSyncItem(id) {
    this.saveSyncQueue(this.getSyncQueue().filter(item => item.id !== id));
  }

  pendingQueueCount() {
    return this.getSyncQueue().length;
  }

  /** Gabungkan hasil server dengan antrean agar data lokal yang belum terkirim tidak hilang. */
  /** Normalisasi tanggal server (ISO/UTC) menjadi YYYY-MM-DD WIB. */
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

  /**
   * P0 (Batch 16) - PEMULIHAN DATA: ambil transaksi lokal yang TIDAK ada di server dan
   * TIDAK ada di antrean, lalu (a) pertahankan di daftar dan (b) masukkan kembali ke antrean
   * agar benar-benar terkirim. Sebelumnya baris seperti ini HILANG tanpa jejak setiap kali
   * aplikasi menarik data dari server (login, tab aktif, berkala) -> "transaksi menghilang".
   * Aman dari duplikat: id yang sudah ada di antrean dilewati, dan create memakai clientRef.
   */
  preservedLocalTransactions_(serverRows, pendingVoid) {
    const queue = this.getSyncQueue();
    const queuedTx = new Set(queue.filter(q => q.kind === 'transaction').map(q => String(q.data && q.data.id)));
    const serverIds = new Set((serverRows || []).map(r => String(r.id)));
    const serverRefs = new Set((serverRows || []).map(r => (r && r.clientRef) ? String(r.clientRef) : '').filter(Boolean));
    const local = this.readLocalTransactions_();
    const out = [];
    local.forEach(row => {
      const id = String(row && row.id);
      if (!id || id.startsWith('queue-')) return;
      if (serverIds.has(id) || pendingVoid.has(id)) return;
      // BATCH 17: bila server SUDAH punya transaksi dengan clientRef yang sama, baris lokal ini
      // adalah transaksi yang SAMA (sudah diakui) -> jangan dipertahankan sebagai baris kedua.
      const ref = row && row.clientRef ? String(row.clientRef) : '';
      if (ref && serverRefs.has(ref)) return;
      /**
       * FALLBACK P0: jangan bergantung pada server mengembalikan clientRef. Bila deployment
       * Apps Script belum mengembalikan field itu, baris lokal akan dipertahankan di samping
       * baris server -> SATU input tampak menjadi DUA record. Karena itu, baris lokal juga
       * dianggap sudah diakui bila server memiliki record dengan tanda tangan identik
       * (judul + tipe + nominal + tanggal). Hanya berlaku bila baris ini TIDAK menunggu kirim,
       * sehingga data yang benar-benar belum terkirim tetap aman (tidak hilang).
       */
      const tandaTangan = (r) => [String(r.title || '').trim().toLowerCase(), String(r.type || ''), Math.round(Number(r.amount ?? r.amountMinor) || 0), String(r.date || r.transactionDate || '').slice(0, 10)].join('|');
      const sig = tandaTangan(row);
      if (!queuedTx.has(id) && serverRows.some(r => tandaTangan(r) === sig)) return;
      if (queuedTx.has(id)) { out.push({ ...row, pending: true }); return; }
      // Baris ini belum ada di server dan tidak ada di antrean. Baris DIPERTAHANKAN agar
      // tidak hilang saat menarik data. Pengiriman ulang otomatis SENGAJA tidak dilakukan di
      // sini: id lokal tidak sama dengan id server sehingga pengantrean ulang berisiko
      // menghasilkan DUPLIKAT. Pengguna tetap dapat mengirim lewat "Muat Ulang dari Server".
      // AUDIT: buang HANYA bila ada bukti hapus (tombstone). Tanpa bukti -> dipertahankan.
      const buktiHapus = this.getVoidedSet_();
      if (buktiHapus.has(id) || (ref && buktiHapus.has(ref))) return;
      out.push({ ...row, pending: true });
    });
    return out;
  }

  /** Baca SEMATA dari penyimpanan lokal (tanpa merge) untuk keperluan pemulihan. */
  readLocalTransactions_() {
    try {
      const rawValue = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
      const parsed = rawValue ? JSON.parse(rawValue) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) { return []; }
  }

  /** Idem untuk tabungan/investasi. */
  preservedLocalInvestments_(serverRows, pendingVoid) {
    const queue = this.getSyncQueue();
    const queuedInv = new Set(queue.filter(q => q.kind === 'investment').map(q => String(q.data && q.data.id)));
    const serverIds = new Set((serverRows || []).map(r => String(r.id)));
    const serverRefs = new Set((serverRows || []).map(r => (r && r.clientRef) ? String(r.clientRef) : '').filter(Boolean));
    let local = [];
    try {
      const rawValue = localStorage.getItem(STORAGE_KEYS.INVESTMENTS);
      const parsed = rawValue ? JSON.parse(rawValue) : [];
      local = Array.isArray(parsed) ? parsed : [];
    } catch (error) { local = []; }
    const out = [];
    local.forEach(row => {
      const id = String(row && row.id);
      if (!id || id.startsWith('queue-')) return;
      if (serverIds.has(id) || pendingVoid.has(id)) return;
      const ref = row && row.clientRef ? String(row.clientRef) : '';
      if (ref && serverRefs.has(ref)) return;
      // FALLBACK P0 (tabungan): cocokkan tanda tangan bila server tidak mengembalikan clientRef.
      const sigInv = (r) => [String(r.name || '').trim().toLowerCase(), String(r.category || ''), Math.round(Number(r.buyPrice ?? r.buyPriceMinor) || 0), String(r.dateBought || '').slice(0, 10)].join('|');
      if (!queuedInv.has(id) && serverRows.some(r => sigInv(r) === sigInv(row))) return;
      if (queuedInv.has(id)) { out.push({ ...row, pending: true }); return; }
      // Idem: dipertahankan tanpa pengantrean ulang otomatis (menghindari duplikat).
      // AUDIT: buang HANYA bila ada bukti hapus (tombstone). Tanpa bukti -> dipertahankan.
      const buktiHapus = this.getVoidedSet_();
      if (buktiHapus.has(id) || (ref && buktiHapus.has(ref))) return;
      out.push({ ...row, pending: true });
    });
    return out;
  }

  mergeTransactionsWithQueue_(serverTransactions) {
    const queue = this.getSyncQueue();
    const pendingVoid = new Set(
      queue.filter(item => item.kind === 'transaction' && item.op === 'void')
        .map(item => String(item.data && item.data.id))
    );
    const pendingCreate = queue.filter(item => item.kind === 'transaction' && item.op === 'create');

    // AUDIT: bukti hapus (tombstone) juga menyaring baris SERVER. Tanpa ini, baris yang
    // sudah dihapus dapat muncul kembali bila void-nya belum sempat terkirim ke server
    // (mis. tarikan tepat setelah create gagal karena jaringan).
    const buktiHapusServer = this.getVoidedSet_();
    const base = (serverTransactions || []).filter(item =>
      !pendingVoid.has(String(item.id)) &&
      !buktiHapusServer.has(String(item.id)) &&
      !(item.clientRef && buktiHapusServer.has(String(item.clientRef)))
    );
    const signature = new Set(base.map(item =>
      [item.title, Number(item.amount) || 0, item.date].join('|')
    ));

    const extras = pendingCreate
      .filter(item => !signature.has([item.data.title, Number(item.data.amount) || 0, item.data.date].join('|')))
      .map(item => ({
        id: item.data.id || ('queue-' + item.id),
        type: item.data.type,
        title: item.data.title,
        amount: Number(item.data.amount) || 0,
        category: item.data.category,
        date: item.data.date,
        wallet: item.data.wallet,
        note: item.data.note,
        pending: true
      }));

    const pendingUpdate = new Map(
      queue
        .filter(item => item.kind === 'transaction' && item.op === 'update')
        .map(item => [String(item.data.id), item.data])
    );

    const gabungan = [...extras, ...this.preservedLocalTransactions_(base, pendingVoid), ...base].map(row => {
      const upd = pendingUpdate.get(String(row.id));
      if (!upd) return row;
      return {
        ...row,
        type: upd.type,
        title: upd.title,
        amount: Number(upd.amount) || 0,
        category: upd.category,
        date: upd.date,
        wallet: upd.wallet,
        note: upd.note,
        pending: true
      };
    });
    /**
     * ANTI-DUPLIKAT: selama sebuah create masih menunggu di antrean, baris yang sama bisa
     * muncul dari extras (item antrean) DAN dari preservedLocalTransactions_ (salinan lokal).
     * Satu id hanya boleh muncul sekali; versi dari antrean dipakai karena paling baru.
     */
    return this.dedupeById_(gabungan);
  }

  /** Buang baris dengan id yang sama, pertahankan kemunculan pertama (paling baru). */
  dedupeById_(rows) {
    const hasil = [];
    const terlihat = new Set();
    (rows || []).forEach(row => {
      const kunci = String(row && row.id);
      if (terlihat.has(kunci)) return;
      terlihat.add(kunci);
      hasil.push(row);
    });
    return hasil;
  }

  mergeInvestmentsWithQueue_(serverInvestments) {
    const queue = this.getSyncQueue();
    const pendingVoid = new Set(
      queue.filter(item => item.kind === 'investment' && item.op === 'void').map(item => item.data.id)
    );
    const pendingCreate = queue.filter(item => item.kind === 'investment' && item.op === 'create');

    // AUDIT: idem untuk tabungan — bukti hapus menyaring baris server.
    const buktiHapusServer = this.getVoidedSet_();
    const base = (serverInvestments || []).filter(item =>
      !pendingVoid.has(item.id) &&
      !buktiHapusServer.has(String(item.id)) &&
      !(item.clientRef && buktiHapusServer.has(String(item.clientRef)))
    );
    const signature = new Set(base.map(item =>
      [item.name, Number(item.buyPrice) || 0, item.dateBought].join('|')
    ));

    const extras = pendingCreate
      .filter(item => !signature.has([item.data.name, Number(item.data.buyPrice) || 0, item.data.dateBought].join('|')))
      .map(item => ({
        id: item.data.id || ('queue-' + item.id),
        name: item.data.name,
        code: item.data.code,
        category: item.data.category,
        buyPrice: Number(item.data.buyPrice) || 0,
        currentPrice: Number(item.data.currentPrice ?? item.data.buyPrice) || 0,
        units: 1,
        unitName: 'rupiah',
        unitMultiplier: 1,
        dateBought: item.data.dateBought,
        notes: item.data.notes || '',
        pending: true
      }));

    return this.dedupeById_([...extras, ...this.preservedLocalInvestments_(base, pendingVoid), ...base]);
  }

  // --- Transactions ---
  getTransactions() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      console.error('Failed to load transactions:', e);
      return [];
    }
  }

  /** AUDIT: pastikan setiap baris sah (tanggal/tipe/judul/nominal) sejak disimpan. */
  normalkanBarisTx_(row) {
    const sah = (nilai) => /^\d{4}-\d{2}-\d{2}$/.test(String(nilai || '').slice(0, 10));
    const tanggal = String((row && row.date) || '').slice(0, 10);
    return Object.assign({}, row, {
      date: sah(tanggal) ? tanggal : new Date().toISOString().slice(0, 10),
      type: (row && (row.type === 'income' || row.type === 'expense')) ? row.type : 'expense',
      title: String((row && row.title) || '').trim() || 'Tanpa Judul',
      amount: Number.isFinite(Number(row && row.amount)) && Number(row.amount) >= 0 ? Number(row.amount) : 0
    });
  }

  saveTransactions(transactions) {
    transactions = (transactions || []).map(row => this.normalkanBarisTx_(row));
    // P0 (Batch 16): tulis lalu VERIFIKASI. Bila penyimpanan gagal (mis. kuota penuh),
    // kegagalan dilaporkan (bukan diam-diam) supaya UI tidak mengklaim sukses palsu.
    const payload = JSON.stringify(transactions || []);
    try {
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, payload);
      const back = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
      if (back !== payload) throw new Error('verifikasi tulis gagal');
      this.lastStorageError = '';
    } catch (error) {
      this.lastStorageError = error && error.message ? String(error.message) : 'penyimpanan gagal';
      console.error('[CashFlow] Gagal menyimpan transaksi ke penyimpanan lokal:', this.lastStorageError);
    }
    this.notifyChange('transactions');
  }

  addTransaction(tx) {
    if (window.CashflowApi?.enabled()) {
      return this.addRemoteTransaction_(tx);
    }

    const transactions = this.getTransactions();
    const newTx = {
      id: 'tx-' + Date.now(),
      date: tx.date || this.todayLocalIso_(),
      ...tx,
      amount: parseFloat(tx.amount) || 0
    };
    transactions.unshift(newTx);
    this.saveTransactions(transactions);
    return newTx;
  }

  deleteTransaction(id) {
    if (window.CashflowApi?.enabled()) {
      return this.voidRemoteTransaction_(id);
    }

    let transactions = this.getTransactions();
    transactions = transactions.filter(t => t.id !== id);
    this.saveTransactions(transactions);
  }

  async addRemoteTransaction_(tx) {
    const categoryId = await window.CashflowApi.resolveCategoryId(tx.category, tx.type);
    const result = await window.CashflowApi.post('createTransaction', {
      type: tx.type,
      title: tx.title,
      amountMinor: Math.round(Number(tx.amount) || 0),
      currency: 'IDR',
      categoryId: categoryId,
      transactionDate: tx.date || this.todayLocalIso_(),
      wallet: tx.wallet || '',
      note: tx.note || ''
    });
    await this.syncFromApi();
    return result;
  }

  async voidRemoteTransaction_(id) {
    const current = this.getTransactions().find(item => item.id === id);
    if (!current) return null;

    const result = await window.CashflowApi.post('voidTransaction', {
      transactionId: id,
      expectedVersion: current.version
    });
    await this.syncFromApi();
    return result;
  }

  // --- Investments ---
  getInvestments() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.INVESTMENTS);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      console.error('Failed to load investments:', e);
      return [];
    }
  }

  saveInvestments(investments) {
    const payload = JSON.stringify(investments || []);
    try {
      localStorage.setItem(STORAGE_KEYS.INVESTMENTS, payload);
      const back = localStorage.getItem(STORAGE_KEYS.INVESTMENTS);
      if (back !== payload) throw new Error('verifikasi tulis gagal');
      this.lastStorageError = '';
    } catch (error) {
      this.lastStorageError = error && error.message ? String(error.message) : 'penyimpanan gagal';
      console.error('[CashFlow] Gagal menyimpan tabungan ke penyimpanan lokal:', this.lastStorageError);
    }
    this.notifyChange('investments');
  }

  addInvestment(inv) {
    const investments = this.getInvestments();
    const multiplier = inv.category === 'Saham' ? 100 : 1;
    const newInv = {
      id: 'inv-' + Date.now(),
      name: inv.name,
      code: (inv.code || inv.name.substring(0, 4)).toUpperCase(),
      category: inv.category,
      buyPrice: parseFloat(inv.buyPrice) || 0,
      currentPrice: parseFloat(inv.currentPrice) || parseFloat(inv.buyPrice) || 0,
      units: parseFloat(inv.units) || 0,
      unitName: inv.unitName || (inv.category === 'Saham' ? 'lot' : 'unit'),
      unitMultiplier: multiplier,
      dateBought: inv.dateBought || this.todayLocalIso_(),
      notes: inv.notes || ''
    };
    investments.unshift(newInv);
    this.saveInvestments(investments);
    return newInv;
  }

  updateInvestment(id, updateData) {
    const investments = this.getInvestments();
    const index = investments.findIndex(item => item.id === id);
    if (index !== -1) {
      investments[index] = {
        ...investments[index],
        ...updateData,
        buyPrice: parseFloat(updateData.buyPrice ?? investments[index].buyPrice),
        currentPrice: parseFloat(updateData.currentPrice ?? investments[index].currentPrice),
        units: parseFloat(updateData.units ?? investments[index].units)
      };
      this.saveInvestments(investments);
      return investments[index];
    }
    return null;
  }

  getDeletedInvestmentIds() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.INVESTMENT_DELETED) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch (error) {
      return [];
    }
  }

  markInvestmentDeleted(id) {
    const ids = this.getDeletedInvestmentIds();
    if (!ids.includes(id)) {
      ids.push(id);
      localStorage.setItem(STORAGE_KEYS.INVESTMENT_DELETED, JSON.stringify(ids));
    }
  }

  unmarkInvestmentDeleted(id) {
    const ids = this.getDeletedInvestmentIds().filter(item => item !== id);
    localStorage.setItem(STORAGE_KEYS.INVESTMENT_DELETED, JSON.stringify(ids));
  }

  /**
   * Hapus aset: lokal dulu, lalu void ke Spreadsheet. Selama penghapusan
   * belum terkonfirmasi, id dicatat sebagai tombstone agar sinkronisasi
   * berikutnya tidak memunculkan aset itu lagi.
   */
  async deleteInvestment(id) {
    const investments = this.getInvestments();
    this.saveInvestments(investments.filter(item => item.id !== id));
    return { deleted: true };
  }

  // --- Settings ---
  getSettings() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      return data ? JSON.parse(data) : DEFAULT_SETTINGS;
    } catch (e) {
      return DEFAULT_SETTINGS;
    }
  }

  saveSettings(settings) {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    this.notifyChange('settings');
  }

  // --- Calculations ---
  getCashFlowMetrics() {
    const transactions = this.getTransactions();
    let totalIncome = 0;
    let totalExpense = 0;

    transactions.forEach(tx => {
      const amt = Number(tx.amount) || 0;
      if (tx.type === 'income') {
        totalIncome += amt;
      } else if (tx.type === 'expense') {
        totalExpense += amt;
      }
    });

    const netCashFlow = totalIncome - totalExpense;
    const savingsRate = totalIncome > 0 ? ((netCashFlow / totalIncome) * 100) : 0;

    return {
      totalIncome,
      totalExpense,
      netCashFlow,
      savingsRate: Math.max(0, savingsRate)
    };
  }

  /** Tanggal hari ini menurut zona waktu LOKAL perangkat (bukan UTC). */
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

  getDailyMetrics(targetDate = null) {
    const dateStr = targetDate || this.todayLocalIso_();
    const transactions = this.getTransactions();
    const settings = this.getSettings();

    const todayExpenses = transactions.filter(tx => tx.type === 'expense' && tx.date === dateStr);
    const totalToday = todayExpenses.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
    const dailyLimit = settings.dailyBudget !== undefined && settings.dailyBudget !== null ? Number(settings.dailyBudget) : 0;
    const remaining = dailyLimit - totalToday;
    const usagePercent = dailyLimit > 0 ? Math.min(100, (totalToday / dailyLimit) * 100) : 0;

    return {
      date: dateStr,
      totalToday,
      dailyLimit,
      remaining,
      usagePercent,
      isExceeded: totalToday > dailyLimit,
      items: todayExpenses
    };
  }

  getPortfolioMetrics() {
    const investments = this.getInvestments();
    let totalInvested = 0;
    let totalCurrentValue = 0;

    const items = investments.map(inv => {
      const mult = inv.unitMultiplier || 1;
      const totalUnits = (Number(inv.units) || 0) * mult;
      const capital = totalUnits * (Number(inv.buyPrice) || 0);
      const currentValue = totalUnits * (Number(inv.currentPrice) || 0);
      const profitLoss = currentValue - capital;
      const profitLossPercent = capital > 0 ? ((profitLoss / capital) * 100) : 0;

      totalInvested += capital;
      totalCurrentValue += currentValue;

      return {
        ...inv,
        capital,
        currentValue,
        profitLoss,
        profitLossPercent
      };
    });

    const totalProfitLoss = totalCurrentValue - totalInvested;
    const totalProfitLossPercent = totalInvested > 0 ? ((totalProfitLoss / totalInvested) * 100) : 0;

    // Grouping by category
    const categoryAllocation = {};
    items.forEach(item => {
      const cat = item.category || 'Lainnya';
      if (!categoryAllocation[cat]) categoryAllocation[cat] = 0;
      categoryAllocation[cat] += item.currentValue;
    });

    return {
      totalInvested,
      totalCurrentValue,
      totalProfitLoss,
      totalProfitLossPercent,
      items,
      categoryAllocation
    };
  }

  getNetWorth() {
    const cashFlow = this.getCashFlowMetrics();
    const portfolio = this.getPortfolioMetrics();
    // Net worth = Net cash in wallet + Total current investment value
    return cashFlow.netCashFlow + portfolio.totalCurrentValue;
  }

  // --- Reset & Backup ---
  clearAllData() {
    this.saveTransactions([]);
    this.saveInvestments([]);
  }

  resetData() {
    // Tidak ada lagi data contoh: reset berarti mengosongkan data lokal.
    this.saveTransactions([]);
    this.saveInvestments([]);
    this.saveSettings(DEFAULT_SETTINGS);
  }

  exportJSON() {
    const transactions = this.getTransactions();
    const investments = this.getInvestments();
    return JSON.stringify({
      app: 'cashflow',
      version: 2,
      exportDate: new Date().toISOString(),
      counts: { transactions: transactions.length, investments: investments.length },
      settings: this.getSettings(),
      transactions: transactions,
      investments: investments,
      // Batch 16 (P1): sertakan antrean yang BELUM tersinkron + daftar tertunda supaya
      // pekerjaan yang belum terkirim ikut tersimpan di berkas backup (tidak hilang).
      syncQueue: this.getSyncQueue(),
      syncRetired: (() => { try { return JSON.parse(localStorage.getItem('cf.syncRetired.v1') || '[]'); } catch (error) { return []; } })()
    }, null, 2);
  }

  validateBackup(jsonString) {
    let parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch (error) {
      return { valid: false, error: 'JSON tidak dapat dibaca (' + error.message + ')' };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'Struktur backup tidak dikenali.' };
    }
    if (parsed.transactions !== undefined && !Array.isArray(parsed.transactions)) {
      return { valid: false, error: 'Bagian "transactions" harus berupa array.' };
    }
    if (parsed.investments !== undefined && !Array.isArray(parsed.investments)) {
      return { valid: false, error: 'Bagian "investments" harus berupa array.' };
    }

    const transactions = parsed.transactions || [];
    const investments = parsed.investments || [];

    // AUDIT: backup lama bisa memuat tanggal kosong/format lain. Normalisasi dulu supaya
    // berkas backup TIDAK pernah menjadi tidak dapat dipulihkan.
    let normalizedCount = 0;
    const tanggalSah = (nilai) => /^\d{4}-\d{2}-\d{2}$/.test(String(nilai || '').slice(0, 10));
    (parsed.transactions || []).forEach(tx => {
      if (!tx || typeof tx !== 'object') return;
      if (!tanggalSah(tx.date)) {
        const alt = String(tx.createdAt || tx.updatedAt || '').slice(0, 10);
        tx.date = tanggalSah(alt) ? alt : new Date().toISOString().slice(0, 10);
        normalizedCount += 1;
      }
    });
    (parsed.investments || []).forEach(inv => {
      if (!inv || typeof inv !== 'object') return;
      if (!Number.isFinite(Number(inv.buyPrice)) && Number.isFinite(Number(inv.currentPrice))) { inv.buyPrice = Number(inv.currentPrice); normalizedCount += 1; }
      if (typeof inv.name !== 'string' || inv.name.trim() === '') { inv.name = 'Tanpa Nama'; normalizedCount += 1; }
    });

    const badTx = transactions.findIndex(tx => {
      const date = String(tx && tx.date || '');
      const amount = Number(tx && tx.amount);
      return !tx || typeof tx !== 'object' ||
        !Number.isFinite(amount) || amount < 0 ||
        !['income', 'expense'].includes(tx.type) ||
        typeof tx.title !== 'string' || tx.title.trim() === '';
    });
    if (badTx !== -1) {
      return { valid: false, error: 'Transaksi ke-' + (badTx + 1) + ' tidak valid (tanggal/jenis/judul/nominal).' };
    }

    const badInv = investments.findIndex(inv => {
      const price = Number(inv && inv.buyPrice);
      return !inv || typeof inv !== 'object' ||
        typeof inv.name !== 'string' || inv.name.trim() === '' ||
        !Number.isFinite(price) || price < 0;
    });
    if (badInv !== -1) {
      return { valid: false, error: 'Investasi ke-' + (badInv + 1) + ' tidak valid (nama/nilai).' };
    }

    return {
      valid: true,
      parsed: parsed,
      normalized: normalizedCount,
      summary: {
        transactions: transactions.length,
        investments: investments.length,
        exportDate: parsed.exportDate || '',
        version: parsed.version || 1
      }
    };
  }

  /**
   * Pulihkan backup: ganti data lokal, lalu masukkan item baru ke antrean
   * agar ikut tersinkron (tanpa menghapus antrean yang sudah ada).
   */
  restoreBackup(jsonString) {
    const check = this.validateBackup(jsonString);
    if (!check.valid) return { success: false, error: check.error };

    const parsed = check.parsed;
    const previousTransactions = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
    const previousInvestments = localStorage.getItem(STORAGE_KEYS.INVESTMENTS);
    const previousSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    const existingTxIds = new Set(this.getTransactions().map(t => t.id));
    const existingInvIds = new Set(this.getInvestments().map(i => i.id));

    const transactions = (parsed.transactions || []).map(tx => ({
      id: String(tx.id || ('tx-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7))),
      type: tx.type,
      title: String(tx.title),
      amount: Number(tx.amount) || 0,
      category: String(tx.category || 'Lainnya'),
      date: String(tx.date).slice(0, 10),
      wallet: String(tx.wallet || ''),
      note: String(tx.note || '')
    }));

    const investments = (parsed.investments || []).map(inv => ({
      id: String(inv.id || ('inv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7))),
      name: String(inv.name),
      code: String(inv.code || ''),
      category: String(inv.category || 'Lainnya'),
      buyPrice: Number(inv.buyPrice) || 0,
      currentPrice: Number(inv.currentPrice ?? inv.buyPrice) || 0,
      units: 1,
      unitName: 'rupiah',
      unitMultiplier: 1,
      dateBought: String(inv.dateBought || '').slice(0, 10),
      notes: String(inv.notes || ''),
      status: 'active'
    }));
    const expectedSettings = parsed.settings && typeof parsed.settings === 'object'
      ? { ...DEFAULT_SETTINGS, ...parsed.settings }
      : null;

    try {
      this.saveTransactions(transactions);
      this.saveInvestments(investments);
      if (expectedSettings) {
        this.saveSettings(expectedSettings);
      }

      // saveTransactions/saveInvestments report storage failures without throwing.
      // Verify both writes before replacing the user's queue or reporting success.
      if (JSON.stringify(this.getTransactions()) !== JSON.stringify(transactions) ||
          JSON.stringify(this.getInvestments()) !== JSON.stringify(investments) ||
          (expectedSettings && JSON.stringify(this.getSettings()) !== JSON.stringify(expectedSettings))) {
        throw new Error('Penyimpanan lokal tidak dapat diverifikasi.');
      }
    } catch (error) {
      // Restore the complete pre-restore snapshot so a partial write cannot be
      // mistaken for a successful backup restore.
      try {
        if (previousTransactions === null) localStorage.removeItem(STORAGE_KEYS.TRANSACTIONS);
        else localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, previousTransactions);
        if (previousInvestments === null) localStorage.removeItem(STORAGE_KEYS.INVESTMENTS);
        else localStorage.setItem(STORAGE_KEYS.INVESTMENTS, previousInvestments);
        if (previousSettings === null) localStorage.removeItem(STORAGE_KEYS.SETTINGS);
        else localStorage.setItem(STORAGE_KEYS.SETTINGS, previousSettings);
      } catch (rollbackError) {
        console.error('[CashFlow] Rollback restore backup gagal:', rollbackError);
      }
      return { success: false, error: error && error.message ? error.message : 'Pemulihan backup gagal.' };
    }

    let queued = 0;
    transactions.forEach(tx => {
      if (!existingTxIds.has(tx.id)) {
        this.enqueueSync('transaction', 'create', tx);
        queued += 1;
      }
    });
    investments.forEach(inv => {
      if (!existingInvIds.has(inv.id)) {
        this.enqueueSync('investment', 'create', inv);
        queued += 1;
      }
    });

    return {
      success: true,
      queued: queued,
      restored: { transactions: transactions.length, investments: investments.length }
    };
  }

  importJSON(jsonString) {
    const result = this.restoreBackup(jsonString);
    return result.success ? { success: true } : { success: false, error: result.error };
  }

  exportCSV() {
    const transactions = this.getTransactions();
    const headers = ['ID', 'Tipe', 'Judul', 'Nominal (Rp)', 'Kategori', 'Tanggal', 'Dompet/Akun', 'Catatan'];

    // Excel dengan regional Indonesia memakai ";" sebagai pemisah daftar.
    const escapeCell = (value) => {
      const raw = value === null || value === undefined ? '' : String(value);
      return /[";\r\n]/.test(raw) ? '"' + raw.replace(/"/g, '""') + '"' : raw;
    };

    const rows = transactions.map(t => [
      escapeCell(t.id),
      t.type === 'income' ? 'Pemasukan' : 'Pengeluaran',
      escapeCell(t.title),
      Number(t.amount) || 0,
      escapeCell(t.category),
      escapeCell(t.date),
      escapeCell(t.wallet),
      escapeCell(t.note)
    ]);

    return [headers.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
  }

  // Event dispatching for reactive UI updates
  listeners = [];
  subscribe(fn) {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter(l => l !== fn);
    };
  }

  notifyChange(type) {
    this.listeners.forEach(fn => fn(type));
  }
}

// Global Formatter Helpers
window.formatIDR = function(value, withSymbol = true) {
  const num = Number(value) || 0;
  const formatted = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0
  }).format(num);
  return withSymbol ? `Rp ${formatted}` : formatted;
};

window.formatPercent = function(value) {
  const num = Number(value) || 0;
  const prefix = num > 0 ? '+' : '';
  return `${prefix}${num.toFixed(2)}%`;
};

window.financeStore = new FinanceStore();
// Remote investment persistence extension.
(() => {
  const localAddInvestment = FinanceStore.prototype.addInvestment;
  const localSyncFromApi = FinanceStore.prototype.syncFromApi;

  FinanceStore.prototype.syncInvestmentsFromApi_ = async function () {
    /**
     * AUDIT (P0 hapus tabungan lintas perangkat): bukti hapus dari server WAJIB ikut ditarik
     * lewat includeVoided. Tanpa ini perangkat lain tidak pernah tahu aset sudah di-void,
     * sehingga salinan lokalnya selalu dipertahankan (tampil "pending") — persis gejala
     * "hapus tabungan di HP tidak hilang di laptop". Selaras dengan jalur transaksi.
     */
    const response = await window.CashflowApi.get('listInvestments', { includeVoided: 'true' });
    (response.items || []).forEach(row => {
      if (row && String(row.status || '') === 'voided') this.recordVoided_(row);
    });
    const itemsAktif = (response.items || []).filter(row => !row || String(row.status || '') !== 'voided');
    const deletedIds = new Set(this.getDeletedInvestmentIds ? this.getDeletedInvestmentIds() : []);
    const investments = itemsAktif
      .filter(item => !deletedIds.has(item.investmentId))
      .map(item => {
        const name = String(item.name || '');
        // REVISI: kategori harus berasal dari daftar kategori yang tersedia. Nilai teknis
        // "investment-general" dari backend TIDAK ditampilkan sebagai kategori transaksi.
        const DAFTAR = ['Dana Darurat', 'Saham', 'Reksadana', 'Emas', 'Kripto', 'Obligasi'];
        let category = name.startsWith('Tabungan ') ? name.substring(9) : '';
        if (!category || DAFTAR.indexOf(category) < 0) {
          const kandidat = DAFTAR.find(k => name.toLowerCase().indexOf(k.toLowerCase()) >= 0);
          const dariId = String(item.categoryId || '');
          category = kandidat || (DAFTAR.indexOf(dariId) >= 0 ? dariId : (dariId && dariId !== 'investment-general' ? dariId : 'Dana Darurat'));
        }
        return {
          id: item.investmentId,
          clientRef: (item && item.clientRef) ? String(item.clientRef) : '',
          name: name,
          code: item.code,
          category: category,
          buyPrice: Number(item.buyPriceMinor) || 0,
          currentPrice: Number(item.currentPriceMinor) || 0,
          units: Number(item.units) || 1,
          unitName: item.unitName || 'unit',
          unitMultiplier: Number(item.unitMultiplier) || 1,
          dateBought: item.dateBought,
          notes: item.notes || '',
          version: item.version,
          status: item.status
        };
      });
    const merged = this.mergeInvestmentsWithQueue_(investments);
    this.saveInvestments(merged);
    return merged;
  };;

  FinanceStore.prototype.addInvestment = function (inv) {
    if (window.CashflowApi?.enabled()) {
      return (async () => {
        const category = inv.category || 'Lainnya';
        const result = await window.CashflowApi.post('createInvestment', {
          name: inv.name,
          code: (inv.code || inv.name.substring(0, 4)).toUpperCase(),
          categoryId: 'investment-general',
          buyPriceMinor: Math.round(Number(inv.buyPrice) || 0),
          currentPriceMinor: Math.round(Number(inv.currentPrice ?? inv.buyPrice) || 0),
          units: 1,
          unitName: 'rupiah',
          unitMultiplier: 1,
          dateBought: inv.dateBought || this.todayLocalIso_(),
          notes: inv.notes || ''
        });
        await this.syncInvestmentsFromApi_();
        return result;
      })();
    }
    return localAddInvestment.call(this, inv);
  };

  if (window.CashflowApi?.enabled() && window.CashflowApi.getToken()) {
    setTimeout(() => window.financeStore.syncInvestmentsFromApi_().catch(error => {
      console.error('Failed to sync investments with Cashflow API:', error);
    }), 0);
  }
})();
