/**
 * LightWatch API (Google Apps Script Web App).
 *
 * Усі запити — POST з тілом JSON і Content-Type: text/plain (без CORS preflight):
 *   { "token": "...", "action": "bootstrap", ...params }
 * Відповідь: { "ok": true, "data": ... } або { "ok": false, "error": "..." }
 *
 * Тригери (ставить setup()):
 *   fetchTick — раз на 5 хв: забирає графік з api-poweron.toe.com.ua, шле пуші про зміни (Fetch.gs);
 *   alertTick — щохвилини: пуші «скоро відключення» з кешованого графіка (Push.gs).
 */

var ACTIONS = {
  bootstrap: actionBootstrap,
  refresh: actionRefresh,
  pushKey: actionPushKey,
  subscribePush: actionSubscribePush,
  unsubscribePush: actionUnsubscribePush,
  getPushPrefs: actionGetPushPrefs,
  testPush: actionTestPush
};

// Адреса за замовчуванням: Струсів (Микулинецька ОТГ), вул. Скала, 1 — черга ГПВ 1.2.
var DEFAULT_ADDRESS = {
  CITY_ID: '20988',
  STREET_ID: '32565',
  BUILDING: '1',
  GROUP: '1.2',
  ADDRESS_LABEL: 'Струсів, вул. Скала, 1'
};

// ---------- entry points ----------

function doGet() {
  return json({ ok: true, data: { service: 'lightwatch-api', version: 1 } });
}

function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken(req.token);
    checkInstall();
    var fn = ACTIONS[req.action];
    if (!fn) throw new ApiError('Невідома дія: ' + req.action);
    return json({ ok: true, data: fn(req) });
  } catch (err) {
    return json({ ok: false, error: err instanceof ApiError ? err.message : 'Помилка сервера: ' + err.message });
  }
}

// Файл проєкту → функція, що в ньому визначена: якщо функції немає, файл не вставили (або вставили не той).
var REQUIRED_FILES = {
  'Db.gs': 'readTable',
  'Schedule.gs': 'findBlocks',
  'Fetch.gs': 'fetchTick',
  'Push.gs': 'alertTick',
  'WebPush.gs': 'WebPush'
};

/** Назви файлів, яких бракує в проєкті Apps Script. */
function missingFiles() {
  return Object.keys(REQUIRED_FILES).filter(function (f) {
    try { return eval(REQUIRED_FILES[f]) === undefined; } catch (e) { return true; } // ReferenceError — немає
  });
}

function checkInstall() {
  var miss = missingFiles();
  if (miss.length) {
    throw new ApiError('У проєкті Apps Script бракує файлів: ' + miss.join(', ') +
      '. Додай їх з репозиторію, запусти setup і розгорни нову версію.');
  }
}

/** Запустити з редактора (і після оновлення коду): вкладки, адреса, токен, ключі, тригери, перший знімок. */
function setup() {
  checkInstall();
  ensureSchema();
  var props = PropertiesService.getScriptProperties();
  Object.keys(DEFAULT_ADDRESS).forEach(function (k) {
    if (!props.getProperty(k)) props.setProperty(k, DEFAULT_ADDRESS[k]);
  });
  var token = props.getProperty('API_TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('API_TOKEN', token);
  }
  vapidKeys();
  ensureTriggers();
  Logger.log('Готово. API_TOKEN: ' + token);
  return token;
}

// ---------- actions ----------

function actionBootstrap() {
  var st = loadState();
  var changes = readTable('Changes').slice(-30).reverse();
  return {
    address: address(),
    group: st.group || address().group,
    days: st.days || {},
    lastFetchAt: st.lastFetchAt || '',
    lastOkAt: st.lastOkAt || '',
    errorCount: st.errorCount || 0,
    lastError: st.lastError || '',
    changes: changes,
    serverNow: nowIso()
  };
}

/** Примусове оновлення (pull-to-refresh). Не частіше разу на хвилину. */
function actionRefresh() {
  var st = loadState();
  if (!st.lastFetchAt || Date.now() - Date.parse(st.lastFetchAt) > 60000) fetchTick();
  return actionBootstrap();
}

// ---------- state ----------

/** Поточний знімок графіка (властивість STATE): { group, days: { date: {slots, dateCreate, fetchedAt} }, ... }. */
function loadState() {
  var raw = PropertiesService.getScriptProperties().getProperty('STATE');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveState(st) {
  PropertiesService.getScriptProperties().setProperty('STATE', JSON.stringify(st));
}

function address() {
  var p = PropertiesService.getScriptProperties();
  return {
    cityId: p.getProperty('CITY_ID') || DEFAULT_ADDRESS.CITY_ID,
    streetId: p.getProperty('STREET_ID') || DEFAULT_ADDRESS.STREET_ID,
    building: p.getProperty('BUILDING') || DEFAULT_ADDRESS.BUILDING,
    group: p.getProperty('GROUP') || DEFAULT_ADDRESS.GROUP,
    label: p.getProperty('ADDRESS_LABEL') || DEFAULT_ADDRESS.ADDRESS_LABEL
  };
}

/** Ставить обидва тригери (якщо їх ще немає). */
function ensureTriggers() {
  var have = {};
  ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = true; });
  if (!have.fetchTick) ScriptApp.newTrigger('fetchTick').timeBased().everyMinutes(5).create();
  if (!have.alertTick) ScriptApp.newTrigger('alertTick').timeBased().everyMinutes(1).create();
}

/** Київський настінний час: { date: 'yyyy-MM-dd', min }. */
function kyivNow(d) {
  var tz = Session.getScriptTimeZone();
  var hm = Utilities.formatDate(d, tz, 'HH:mm').split(':');
  return { date: Utilities.formatDate(d, tz, 'yyyy-MM-dd'), min: Number(hm[0]) * 60 + Number(hm[1]) };
}

// ---------- helpers ----------

function ApiError(message) {
  this.message = message;
}
ApiError.prototype = Object.create(Error.prototype);

function checkToken(token) {
  var expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!expected || token !== expected) throw new ApiError('Невірний токен');
}

function requireString(v, field) {
  var s = str(v);
  if (!s) throw new ApiError('Потрібне поле ' + field);
  return s;
}

function str(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function nowIso() { return new Date().toISOString(); }

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
