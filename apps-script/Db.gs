/**
 * Схема таблиці та примітивні операції з вкладками.
 * Кожна вкладка = одна сутність, перший рядок — заголовки.
 */

var SCHEMA = {
  // журнал змін графіка (екран «Історія»)
  Changes: ['at', 'date', 'kind', 'before', 'after', 'summary'],
  // підписки на пуші: один рядок = один пристрій
  PushSubs: ['endpoint', 'p256dh', 'auth', 'name', 'leads', 'changes', 'tomorrow', 'grey', 'restore', 'created_at', 'sync', 'quiet'],
  // кожна синхронізація з сайтом обленерго (останні 7 днів)
  SyncLog: ['at', 'ok', 'code', 'ms', 'group', 'days', 'events', 'error']
};

var NUMBER_COLUMNS = ['code', 'ms'];
var BOOL_COLUMNS = ['changes', 'tomorrow', 'grey', 'restore', 'sync', 'ok'];
// скільки рядків має бути у вкладці (журнал синхронізацій: 7 днів × 288 + запас)
var MIN_ROWS = { SyncLog: 2600 };

function db() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet(name) {
  var sh = db().getSheetByName(name);
  if (!sh) throw new Error('Немає вкладки "' + name + '". Запусти setup().');
  return sh;
}

function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Вкладка -> масив обʼєктів за SCHEMA. */
function readTable(name) {
  var cols = SCHEMA[name];
  var sh = getSheet(name);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  var values = sh.getRange(2, 1, lastRow - 1, cols.length).getValues();
  return values
    .filter(function (r) { return r.some(function (v) { return v !== '' && v !== null; }); })
    .map(function (r) {
      var o = {};
      cols.forEach(function (c, i) { o[c] = fromCell(c, r[i]); });
      return o;
    });
}

function appendRows(name, rows) {
  if (!rows || !rows.length) return;
  var cols = SCHEMA[name];
  var sh = getSheet(name);
  var start = Math.max(sh.getLastRow(), 1) + 1;
  sh.getRange(start, 1, rows.length, cols.length).setValues(rows.map(function (o) { return toRow(name, o); }));
}

/** Повністю перезаписує дані вкладки (заголовок лишається). */
function writeTable(name, rows) {
  var cols = SCHEMA[name];
  var sh = getSheet(name);
  var lastRow = sh.getLastRow();
  if (lastRow > 1) sh.getRange(2, 1, lastRow - 1, cols.length).clearContent();
  appendRows(name, rows);
}

/** Видаляє рядки, для яких pred(row) === true, і додає newRows. */
function replaceWhere(name, pred, newRows) {
  var kept = readTable(name).filter(function (r) { return !pred(r); });
  writeTable(name, kept.concat(newRows || []));
}

function toRow(name, o) {
  return SCHEMA[name].map(function (c) {
    var v = o[c];
    if (v === undefined || v === null) return '';
    if (BOOL_COLUMNS.indexOf(c) !== -1) return v === true || v === 'TRUE' || v === 'true';
    return v;
  });
}

function fromCell(col, v) {
  if (v instanceof Date) return formatDate(v);
  if (BOOL_COLUMNS.indexOf(col) !== -1) return v === true || String(v).toUpperCase() === 'TRUE';
  if (NUMBER_COLUMNS.indexOf(col) !== -1) {
    if (v === '' || v === null) return null;
    var n = Number(String(v).replace(',', '.'));
    return isNaN(n) ? null : n;
  }
  return v === null ? '' : String(v);
}

function formatDate(d) {
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/** Створює вкладки, заголовки, текстовий формат для текстових колонок (щоб дати не перетворювались). */
function ensureSchema() {
  var ss = db();
  Object.keys(SCHEMA).forEach(function (name) {
    var cols = SCHEMA[name];
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var need = MIN_ROWS[name] || 0;
    if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    cols.forEach(function (c, i) {
      var isText = NUMBER_COLUMNS.indexOf(c) === -1 && BOOL_COLUMNS.indexOf(c) === -1;
      if (isText) sh.getRange(2, i + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
  });
  // прибрати дефолтний порожній аркуш, якщо він є
  ['Sheet1', 'Аркуш1', 'Лист1'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && ss.getSheets().length > 1 && sh.getLastRow() === 0) ss.deleteSheet(sh);
  });
}
