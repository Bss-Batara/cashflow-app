/**
 * Fail-closed authentication and explicit access allowlist.
 *
 * A blank active-user email is never accepted. The frontend cannot provide
 * or override the authenticated identity.
 */
// Apps Script evaluates project files in one global scope. Keep authentication
// configuration behind a function so Auth.gs has no cross-file global
// initialization dependency and no global authentication constant that can
// collide with manually transferred code.
function getCashflowAuthConfig_() {
  return Object.freeze({
    allowlistKey: getCashflowConfig_().allowlistProperty
  });
}

/**
 * Configure the explicit Google account allowlist.
 * Run manually by an administrator from the Apps Script editor.
 *
 * @param {string[]} emails Google account email addresses.
 */
function configureAllowedUsers(emails) {
  if (!Array.isArray(emails) || emails.length === 0) {
    throw new Error('At least one allowlisted email address is required.');
  }

  const normalized = emails
    .map(email => String(email || '').trim().toLowerCase())
    .filter(Boolean);

  if (normalized.length !== emails.length || normalized.some(email => !isEmail_(email))) {
    throw new Error('The allowlist contains an invalid email address.');
  }

  const unique = [...new Set(normalized)];
  const authConfig = getCashflowAuthConfig_();
  PropertiesService.getScriptProperties()
    .setProperty(authConfig.allowlistKey, JSON.stringify(unique));

  return { configured: true, count: unique.length };
}

/**
 * Configures the approved test account for manual Apps Script verification.
 * This is an administrator-only setup helper, not a production endpoint.
 */
function setupCashflowTestAllowlist(emails) {
  if (!Array.isArray(emails) || emails.length === 0) {
    throw new Error('Pass an explicit dummy staging email allowlist.');
  }
  return configureAllowedUsers(emails);
}

function readCashflowAllowlist_() {
  const authConfig = getCashflowAuthConfig_();
  const raw = PropertiesService.getScriptProperties()
    .getProperty(authConfig.allowlistKey);

  if (!raw) {
    return {
      propertyKey: authConfig.allowlistKey,
      propertyExists: false,
      parsesCorrectly: false,
      users: new Set()
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      propertyKey: authConfig.allowlistKey,
      propertyExists: true,
      parsesCorrectly: false,
      users: new Set()
    };
  }

  const valid = Array.isArray(parsed) && parsed.length > 0 &&
    parsed.every(email => isEmail_(String(email || '').trim().toLowerCase()));

  return {
    propertyKey: authConfig.allowlistKey,
    propertyExists: true,
    parsesCorrectly: valid,
    users: valid
      ? new Set(parsed.map(email => String(email).trim().toLowerCase()))
      : new Set()
  };
}

function getAllowedUsers_() {
  const state = readCashflowAllowlist_();

  if (!state.propertyExists) {
    throw new Error('Access allowlist is not configured. Access denied.');
  }

  if (!state.parsesCorrectly) {
    throw new Error('Access allowlist is malformed or empty. Access denied.');
  }

  return state.users;
}

/**
 * Reports allowlist configuration health without exposing the stored emails.
 */
function diagnoseCashflowAllowlist() {
  const state = readCashflowAllowlist_();
  const activeEmail = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  const effectiveEmail = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();

  return {
    propertyKey: state.propertyKey,
    propertyExists: state.propertyExists,
    parsesCorrectly: state.parsesCorrectly,
    storedEntryCount: state.users.size,
    activeEmail: activeEmail,
    activeIdentityPresent: Boolean(activeEmail),
    effectiveIdentityPresent: Boolean(effectiveEmail),
    activeIdentityAllowlisted: Boolean(
      activeEmail && state.parsesCorrectly && state.users.has(activeEmail)
    ),
    failClosed: true
  };
}

/**
 * Returns the authenticated active user or throws.
 * This is intentionally not used by initialization until the allowlist exists.
 */
function requireAuthorizedUser() {
  // Identitas dari token login (username/password) diutamakan bila ada.
  if (CASHFLOW_REQUEST_IDENTITY) {
    return CASHFLOW_REQUEST_IDENTITY;
  }

  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();

  if (!email) {
    throw new Error('Authenticated Google account could not be verified. Access denied.');
  }

  if (!getAllowedUsers_().has(email)) {
    throw new Error('Google account is not allowlisted. Access denied.');
  }

  return { email: email };
}

/**
 * Manual deployment diagnostic. This reports identity state without granting
 * access and without touching spreadsheet data.
 */
function verifyAuthenticationConfiguration() {
  const allowlistDiagnostic = diagnoseCashflowAllowlist();

  return {
    executeAs: 'USER_DEPLOYING',
    access: 'ANYONE_ANONYMOUS',
    anonymousAccess: true,
    propertyKey: allowlistDiagnostic.propertyKey,
    propertyExists: allowlistDiagnostic.propertyExists,
    parsesCorrectly: allowlistDiagnostic.parsesCorrectly,
    activeEmail: allowlistDiagnostic.activeEmail,
    activeIdentityPresent: allowlistDiagnostic.activeIdentityPresent,
    activeIdentityAllowlisted: allowlistDiagnostic.activeIdentityAllowlisted,
    effectiveIdentityPresent: allowlistDiagnostic.effectiveIdentityPresent,
    accessWouldBeGranted: allowlistDiagnostic.activeIdentityAllowlisted,
    failClosed: true
  };
}

function isEmail_(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/* ============================================================
   Autentikasi username/password untuk frontend (token based).
   Password tidak pernah disimpan mentah: SHA-256 + salt acak.
   Token disimpan di Script Properties dengan masa berlaku 8 jam.
   ============================================================ */

/** @type {{username: string, ownerId: string}|null} */
var CASHFLOW_REQUEST_IDENTITY = null;

var CASHFLOW_USERS_PROPERTY = 'CASHFLOW_USERS_V1';
var CASHFLOW_TOKENS_PROPERTY = 'CASHFLOW_TOKENS_V1';
var CASHFLOW_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
var CASHFLOW_MAX_LOGIN_FAILS = 5;
var CASHFLOW_MAX_ACCOUNTS = 100;
var CASHFLOW_USER_PREFIX = 'CASHFLOW_USER_V1_';
var CASHFLOW_USER_INDEX_PROPERTY = 'CASHFLOW_USER_INDEX_V1';
var CASHFLOW_LOGIN_LOCK_SECONDS = 600;

function cashflowHex_(bytes) {
  return bytes.map(function (byte) {
    var value = byte < 0 ? byte + 256 : byte;
    return ('0' + value.toString(16)).slice(-2);
  }).join('');
}

function cashflowHashPassword_(password, salt) {
  return cashflowHex_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(password) + ':' + salt,
    Utilities.Charset.UTF_8
  ));
}

function readCashflowUserIndex_() {
  var raw = PropertiesService.getScriptProperties().getProperty(CASHFLOW_USER_INDEX_PROPERTY);
  if (!raw) return [];
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function writeCashflowUserIndex_(list) {
  PropertiesService.getScriptProperties()
    .setProperty(CASHFLOW_USER_INDEX_PROPERTY, JSON.stringify(list));
}

/** Satu akun = satu Script Property, jadi batas 9 KB per nilai tidak terlampaui. */
function readCashflowUser_(username) {
  var raw = PropertiesService.getScriptProperties()
    .getProperty(CASHFLOW_USER_PREFIX + username);
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (error) {
    return null;
  }
}

function writeCashflowUser_(user) {
  PropertiesService.getScriptProperties()
    .setProperty(CASHFLOW_USER_PREFIX + user.username, JSON.stringify(user));
  var index = readCashflowUserIndex_();
  if (index.indexOf(user.username) === -1) {
    index.push(user.username);
    writeCashflowUserIndex_(index);
  }
}

function deleteCashflowUser_(username) {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty(CASHFLOW_USER_PREFIX + username);
  writeCashflowUserIndex_(readCashflowUserIndex_().filter(function (name) {
    return name !== username;
  }));
}

/** Peta seluruh akun; hanya dipakai untuk cek email unik saat pendaftaran. */
function readCashflowUsers_() {
  var users = {};
  readCashflowUserIndex_().forEach(function (username) {
    var user = readCashflowUser_(username);
    if (user) users[username] = user;
  });
  return users;
}

/** Pindahkan akun dari format lama (satu JSON besar) ke properti per akun. */
function migrateLegacyCashflowUsers_() {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty(CASHFLOW_USERS_PROPERTY);
  if (!raw) return;

  var parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return;
  }
  if (!parsed || typeof parsed !== 'object') return;

  var index = readCashflowUserIndex_();
  Object.keys(parsed).forEach(function (username) {
    var user = parsed[username];
    if (!user || !user.username) return;
    props.setProperty(CASHFLOW_USER_PREFIX + user.username, JSON.stringify(user));
    if (index.indexOf(user.username) === -1) index.push(user.username);
  });
  writeCashflowUserIndex_(index);
  props.deleteProperty(CASHFLOW_USERS_PROPERTY);
}

function readCashflowTokens_() {
  var raw = PropertiesService.getScriptProperties().getProperty(CASHFLOW_TOKENS_PROPERTY);
  if (!raw) return {};
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    return {};
  }
}

function writeCashflowTokens_(tokens) {
  var now = Date.now();
  var active = {};
  Object.keys(tokens).forEach(function (token) {
    if (tokens[token] && tokens[token].expiresAt > now) active[token] = tokens[token];
  });
  PropertiesService.getScriptProperties()
    .setProperty(CASHFLOW_TOKENS_PROPERTY, JSON.stringify(active));
}

function cashflowNormalizeUsername_(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Aturan kekuatan password untuk pendaftaran dan penggantian password.
 * Login tidak memakai aturan ini agar akun lama tetap bisa masuk.
 */
function cashflowCheckPasswordStrength_(password) {
  var value = String(password || '');
  if (value.length < 8) {
    throw new Error('Password minimal 8 karakter.');
  }
  if (!/[A-Za-z]/.test(value)) {
    throw new Error('Password harus mengandung huruf.');
  }
  if (!/[0-9]/.test(value)) {
    throw new Error('Password harus mengandung angka.');
  }
  if (!/[^A-Za-z0-9]/.test(value)) {
    throw new Error('Password harus mengandung simbol, misalnya ! @ # \$ %.');
  }
  return true;
}

function cashflowValidateCredentials_(input) {
  var username = cashflowNormalizeUsername_(input && input.username);
  var password = String((input && input.password) || '');

  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    throw new Error('Username 3-32 karakter: huruf kecil, angka, titik, garis bawah, atau strip.');
  }
  if (password.length < 8) {
    throw new Error('Password minimal 8 karakter.');
  }
  if (password.length > 200) {
    throw new Error('Password terlalu panjang.');
  }

  return { username: username, password: password };
}

/**
 * Mendaftarkan akun baru. `email` opsional; bila diisi, email dipakai
 * sebagai ownerId agar data lama (dimiliki email Google) tetap terlihat.
 */
function registerUser(input) {
  var credentials = cashflowValidateCredentials_(input);
  cashflowCheckPasswordStrength_(credentials.password);
  migrateLegacyCashflowUsers_();
  var users = readCashflowUsers_();

  if (readCashflowUser_(credentials.username)) {
    throw new Error('Username sudah terdaftar.');
  }

  if (Object.keys(users).length >= CASHFLOW_MAX_ACCOUNTS) {
    throw new Error('Batas maksimal 100 akun telah tercapai.');
  }

  // Email wajib: dipakai sebagai ownerId untuk memisahkan data antar anggota.
  var email = String((input && input.email) || '').trim().toLowerCase();
  if (!email) {
    throw new Error('Email Google wajib diisi.');
  }
  if (!isEmail_(email)) {
    throw new Error('Email tidak valid.');
  }

  var emailTaken = Object.keys(users).some(function (key) {
    return String(users[key].email || '').toLowerCase() === email;
  });
  if (emailTaken) {
    throw new Error('Email ini sudah dipakai akun lain.');
  }

  var salt = Utilities.getUuid().replace(/-/g, '');
  var account = {
    username: credentials.username,
    ownerId: email,
    email: email,
    salt: salt,
    hash: cashflowHashPassword_(credentials.password, salt),
    createdAt: new Date().toISOString()
  };
  writeCashflowUser_(account);

  return cashflowIssueToken_(account);
}

function loginUser(input) {
  var credentials = cashflowValidateCredentials_(input);
  var cacheKey = 'cashflow-login-fail:' + credentials.username;
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get(cacheKey) || 0);

  if (fails >= CASHFLOW_MAX_LOGIN_FAILS) {
    throw new Error('Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.');
  }

  migrateLegacyCashflowUsers_();
  var user = readCashflowUser_(credentials.username);

  if (!user || user.hash !== cashflowHashPassword_(credentials.password, user.salt)) {
    cache.put(cacheKey, String(fails + 1), CASHFLOW_LOGIN_LOCK_SECONDS);
    throw new Error('Username atau password salah.');
  }

  cache.remove(cacheKey);
  return cashflowIssueToken_(user);
}

function cashflowIssueToken_(user) {
  // Pastikan pemilik punya kategori bawaan agar bisa menyimpan transaksi.
  try {
    seedDefaultCategoriesFor_(user.ownerId || user.username);
  } catch (error) {
    Logger.log('Category seed skipped: ' + error.message);
  }

  var tokens = readCashflowTokens_();
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var expiresAt = Date.now() + CASHFLOW_TOKEN_TTL_MS;

  tokens[token] = {
    username: user.username,
    ownerId: user.ownerId || user.username,
    expiresAt: expiresAt
  };
  writeCashflowTokens_(tokens);

  return {
    token: token,
    username: user.username,
    expiresAt: new Date(expiresAt).toISOString()
  };
}

function logoutUser(token) {
  var tokens = readCashflowTokens_();
  var key = String(token || '').trim();
  if (key && tokens[key]) {
    delete tokens[key];
    writeCashflowTokens_(tokens);
  }
  return { loggedOut: true };
}

function currentUser(token) {
  var tokens = readCashflowTokens_();
  var session = tokens[String(token || '').trim()];
  if (!session || session.expiresAt <= Date.now()) {
    throw new Error('Sesi tidak valid atau sudah berakhir.');
  }
  return {
    username: session.username,
    ownerId: session.ownerId,
    expiresAt: new Date(session.expiresAt).toISOString()
  };
}

/**
 * Menentukan identitas request: token lebih dulu, lalu akun Google.
 * Dipakai Api.gs sebelum dispatch aksi apa pun.
 */
function resolveApiIdentity_(request) {
  var source = request.method === 'GET' ? request.parameters : (request.body || {});
  var payload = source.payload || source;
  var token = String(payload.token || source.token || '').trim();

  if (token) {
    var session = currentUser(token);
    return { email: session.ownerId, username: session.username, token: token };
  }

  var email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (email && getAllowedUsers_().has(email)) {
    return { email: email, username: email, token: '' };
  }

  throw new Error('Access denied. Silakan login terlebih dahulu.');
}

/**
 * Menghapus akun dan seluruh tokennya. Dijalankan administrator lewat
 * clasp run revokeCashflowAccount -p '["username"]'.
 */
function revokeCashflowAccount(username) {
  var key = cashflowNormalizeUsername_(username);
  if (!key) throw new Error('username is required.');

  migrateLegacyCashflowUsers_();
  var existed = Boolean(readCashflowUser_(key));
  if (existed) {
    deleteCashflowUser_(key);
  }

  var tokens = readCashflowTokens_();
  var removed = 0;
  Object.keys(tokens).forEach(function (token) {
    if (cashflowNormalizeUsername_(tokens[token].username) === key) {
      delete tokens[token];
      removed += 1;
    }
  });
  writeCashflowTokens_(tokens);

  return { username: key, userRemoved: existed, tokensRemoved: removed };
}
/**
 * Mengganti password akun yang sedang login. Token lain milik akun yang sama
 * dicabut agar sesi lama tidak tetap aktif.
 */
function changeCashflowPassword(token, currentPassword, newPassword) {
  var session = currentUser(token);
  migrateLegacyCashflowUsers_();
  var key = cashflowNormalizeUsername_(session.username);
  var user = readCashflowUser_(key);

  if (!user) throw new Error('Akun tidak ditemukan.');
  if (user.hash !== cashflowHashPassword_(String(currentPassword || ''), user.salt)) {
    throw new Error('Password saat ini salah.');
  }

  var next = String(newPassword || '');
  cashflowCheckPasswordStrength_(next);
  if (next === String(currentPassword || '')) throw new Error('Password baru harus berbeda dari yang lama.');

  var salt = Utilities.getUuid().replace(/-/g, '');
  user.salt = salt;
  user.hash = cashflowHashPassword_(next, salt);
  user.updatedAt = new Date().toISOString();
  writeCashflowUser_(user);

  var tokens = readCashflowTokens_();
  var revoked = 0;
  Object.keys(tokens).forEach(function (item) {
    if (cashflowNormalizeUsername_(tokens[item].username) === key && item !== token) {
      delete tokens[item];
      revoked += 1;
    }
  });
  writeCashflowTokens_(tokens);

  return { changed: true, otherSessionsRevoked: revoked };
}
/* ============================================================
   Reset password lewat email (token sekali pakai, 15 menit).
   ============================================================ */

var CASHFLOW_RESET_PROPERTY = 'CASHFLOW_RESET_TOKENS_V1';
var CASHFLOW_RESET_TTL_MS = 15 * 60 * 1000;
var CASHFLOW_DEFAULT_APP_URL = 'https://bss-batara.github.io/cashflow-app/';

function getCashflowAppUrl_() {
  return String(PropertiesService.getScriptProperties().getProperty('CASHFLOW_APP_URL_V1') || CASHFLOW_DEFAULT_APP_URL).trim();
}

function readCashflowResetTokens_() {
  var raw = PropertiesService.getScriptProperties().getProperty(CASHFLOW_RESET_PROPERTY);
  if (!raw) return {};
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    return {};
  }
}

function writeCashflowResetTokens_(tokens) {
  var now = Date.now();
  var active = {};
  Object.keys(tokens).forEach(function (token) {
    if (tokens[token] && tokens[token].expiresAt > now) active[token] = tokens[token];
  });
  PropertiesService.getScriptProperties()
    .setProperty(CASHFLOW_RESET_PROPERTY, JSON.stringify(active));
}

function findCashflowUserByEmail_(email) {
  var wanted = String(email || '').trim().toLowerCase();
  if (!wanted) return null;
  var index = readCashflowUserIndex_();
  for (var i = 0; i < index.length; i += 1) {
    var user = readCashflowUser_(index[i]);
    if (user && String(user.email || '').toLowerCase() === wanted) return user;
  }
  return null;
}

/**
 * Kirim tautan reset ke email terdaftar.
 * Respons selalu sama (sent: true) agar email mana yang terdaftar tidak
 * bisa ditebak dari luar.
 */
function forgotCashflowPassword(input) {
  var email = String((input && input.email) || '').trim().toLowerCase();
  if (!isEmail_(email)) {
    throw new Error('Masukkan alamat email yang valid.');
  }

  migrateLegacyCashflowUsers_();
  var user = findCashflowUserByEmail_(email);
  if (!user) {
    return { sent: true };
  }

  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var tokens = readCashflowResetTokens_();
  tokens[token] = {
    username: user.username,
    email: email,
    expiresAt: Date.now() + CASHFLOW_RESET_TTL_MS
  };
  writeCashflowResetTokens_(tokens);

  var link = getCashflowAppUrl_() + '?reset_token=' + token;
  var body = [
    'Halo ' + user.username + ',',
    '',
    'Kami menerima permintaan reset password untuk akun CashFlow Anda.',
    'Buka tautan berikut untuk membuat password baru (berlaku 15 menit):',
    link,
    '',
    'Jika Anda tidak meminta reset, abaikan email ini. Password Anda tidak berubah.'
  ].join('\n');

  var html = [
    '<div style="font-family:system-ui,sans-serif;max-width:520px">',
    '<h2 style="color:#be123c;margin:0 0 12px">Reset Password CashFlow</h2>',
    '<p>Halo <strong>' + user.username + '</strong>,</p>',
    '<p>Kami menerima permintaan reset password untuk akun CashFlow Anda. Tautan ini berlaku <strong>15 menit</strong> dan hanya bisa dipakai sekali.</p>',
    '<p style="margin:24px 0"><a href="' + link + '" style="background:#be123c;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Buat Password Baru</a></p>',
    '<p style="font-size:12px;color:#64748b">Jika tombol tidak berfungsi, salin tautan ini:<br>' + link + '</p>',
    '<p style="font-size:12px;color:#64748b">Abaikan email ini jika Anda tidak meminta reset password.</p>',
    '</div>'
  ].join('');

  try {
    MailApp.sendEmail({ to: email, subject: 'Reset Password CashFlow', body: body, htmlBody: html });
  } catch (error) {
    Logger.log('Gagal mengirim email reset: ' + error.message);
  }

  return { sent: true };
}

function resetCashflowPassword(input) {
  var token = String((input && input.token) || '').trim();
  var newPassword = String((input && input.newPassword) || '');

  if (!token) {
    throw new Error('Token reset tidak ditemukan.');
  }
  if (!newPassword) {
    throw new Error('Password baru wajib diisi.');
  }

  cashflowCheckPasswordStrength_(newPassword);

  var tokens = readCashflowResetTokens_();
  var entry = tokens[token];
  if (!entry || entry.expiresAt <= Date.now()) {
    throw new Error('Tautan reset sudah kedaluwarsa. Silakan minta tautan baru.');
  }

  migrateLegacyCashflowUsers_();
  var user = readCashflowUser_(entry.username);
  if (!user) {
    throw new Error('Akun tidak ditemukan.');
  }

  var salt = Utilities.getUuid().replace(/-/g, '');
  user.salt = salt;
  user.hash = cashflowHashPassword_(newPassword, salt);
  user.updatedAt = new Date().toISOString();
  writeCashflowUser_(user);

  delete tokens[token];
  writeCashflowResetTokens_(tokens);

  // Semua sesi lama dicabut agar password baru berlaku di semua perangkat.
  var sessions = readCashflowTokens_();
  Object.keys(sessions).forEach(function (sessionToken) {
    if (cashflowNormalizeUsername_(sessions[sessionToken].username) === user.username) {
      delete sessions[sessionToken];
    }
  });
  writeCashflowTokens_(sessions);

  return { reset: true, username: user.username };
}

/**
 * Utilitas admin: jalankan fungsi ini dari editor Apps Script untuk memicu
 * permintaan izin script.send_mail sekaligus menguji pengiriman email.
 */
function kirimTesEmailCashflow(tujuan) {
  tujuan = String(tujuan || '').trim().toLowerCase();
  if (!isEmail_(tujuan)) throw new Error('Pass an explicit test recipient email address.');
  MailApp.sendEmail({
    to: tujuan,
    subject: 'Tes Email CashFlow',
    body: 'Jika Anda menerima email ini, izin kirim email untuk aplikasi CashFlow sudah aktif.'
  });
  return {
    sent: true,
    to: tujuan,
    remainingQuota: MailApp.getRemainingDailyQuota()
  };
}
