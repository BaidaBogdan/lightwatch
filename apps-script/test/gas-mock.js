// Мінімальний мок Apps Script (SpreadsheetApp, LockService, ...) для інтеграційних тестів у Node.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Range {
  constructor(sheet, row, col, nr, nc) { Object.assign(this, { sheet, row, col, nr, nc }); }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) {
      const line = [];
      for (let c = 0; c < this.nc; c++) {
        const v = (this.sheet.data[this.row - 1 + r] || [])[this.col - 1 + c];
        line.push(v === undefined ? '' : v);
      }
      out.push(line);
    }
    return out;
  }
  getDisplayValues() { return this.getValues().map((r) => r.map((v) => String(v))); }
  setValues(values) {
    if (values.length !== this.nr || values.some((r) => r.length !== this.nc)) throw new Error('setValues: розмір не збігається');
    values.forEach((r, i) => r.forEach((v, j) => {
      const ri = this.row - 1 + i;
      this.sheet.data[ri] = this.sheet.data[ri] || [];
      this.sheet.data[ri][this.col - 1 + j] = v;
    }));
    return this;
  }
  clearContent() {
    for (let r = 0; r < this.nr; r++) for (let c = 0; c < this.nc; c++) {
      const row = this.sheet.data[this.row - 1 + r];
      if (row) row[this.col - 1 + c] = '';
    }
    return this;
  }
  setNumberFormat() { return this; }
  setFontWeight() { return this; }
}

class Sheet {
  constructor(name, data) { this.name = name; this.data = data || []; this.maxRows = 1000; }
  getName() { return this.name; }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) {
      if ((this.data[i] || []).some((v) => v !== '' && v !== undefined)) return i + 1;
    }
    return 0;
  }
  getMaxRows() { return this.maxRows; }
  insertRowsAfter(_after, n) { this.maxRows += n; }
  getDataRange() {
    const nc = Math.max(0, ...this.data.map((r) => r.length));
    return new Range(this, 1, 1, this.getLastRow(), nc);
  }
  setFrozenRows() {}
}

class Spreadsheet {
  constructor(sheets = []) { this.sheets = sheets; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets; }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
}

// Utilities.formatDate з підтримкою часового поясу для шаблонів 'yyyy-MM-dd' і 'HH:mm'.
function formatDate(d, tz = 'UTC', fmt = 'yyyy-MM-dd') {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((p) => [p.type, p.value])
  );
  return fmt.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day).replace('HH', parts.hour).replace('mm', parts.minute);
}

/**
 * toe(url) → { code, body } — відповідь «сайту обленерго» (за замовчуванням фікстура);
 * pushStatus(url) → HTTP-код сервісу пушів.
 */
function loadGas({ props: initialProps = {}, toe = defaultToe, pushStatus = () => 201, skip = [] } = {}) {
  const active = new Spreadsheet([new Sheet('Sheet1')]);
  const props = { ...initialProps };
  let uuid = 0;
  const fetches = [];
  const pushes = [];
  const triggers = [];
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => active },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); } }) },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate,
      Charset: { UTF_8: 'utf8' },
      base64Encode: (s) => Buffer.from(String(s), 'utf8').toString('base64'),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes.map((b) => b & 255)).toString('base64url'),
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (_alg, str) => [...require('node:crypto').createHash('sha256').update(String(str)).digest()].map((b) => (b > 127 ? b - 256 : b)),
      newBlob: (bytes, type) => ({ bytes: Uint8Array.from(bytes, (b) => b & 255), type, getBytes: () => bytes })
    },
    UrlFetchApp: {
      fetch: (url, opts = {}) => {
        if (url.startsWith('https://api-poweron.toe.com.ua/')) {
          const r = toe(url, opts);
          fetches.push({ url, opts, code: r.code });
          return { getResponseCode: () => r.code, getContentText: () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) };
        }
        const code = pushStatus(url);
        fetches.push({ url, opts, code });
        pushes.push({ url, opts, code });
        return { getResponseCode: () => code };
      }
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ getHandlerFunction: () => t.h })),
      newTrigger: (h) => ({ timeBased: () => ({ everyMinutes: (m) => ({ create: () => triggers.push({ h, m }) }) }) })
    },
    Session: { getScriptTimeZone: () => 'Europe/Kyiv' },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (s) => ({ body: s, setMimeType() { return this; } })
    },
    Logger: { log: () => {} },
    console: { ...console, warn: () => {} }
  };
  vm.createContext(ctx);
  for (const f of ['Db.gs', 'Schedule.gs', 'WebPush.gs', 'Fetch.gs', 'Push.gs', 'Code.gs']) {
    if (skip.includes(f)) continue;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
  }
  const call = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).body);
  return { ctx, active, call, fetches, pushes, triggers, props };
}

const fixture = require('./fixtures/a_gpv_g.json');

/** Фікстура /a_gpv_g + будинок «1» у черзі 1.2. */
function defaultToe(url) {
  if (url.includes('/a_gpv_g?')) return { code: 200, body: fixture };
  if (url.includes('/pw-accounts/building-names?')) return { code: 200, body: { buildingNames: [{ buildingName: '1', chergGpv: '1.2' }] } };
  return { code: 404, body: '{}' };
}

/** Відповідь /a_gpv_g з довільних днів: { 'yyyy-MM-dd': '48 символів 0/1/2' }. */
function graphResponse(days, group = '1.2') {
  const member = Object.entries(days).map(([date, slots], i) => {
    const times = {};
    for (let s = 0; s < 48; s++) {
      const hm = `${String(Math.floor(s / 2)).padStart(2, '0')}:${s % 2 ? '30' : '00'}`;
      times[hm] = { 0: '0', 1: '1', 2: '10' }[slots[s]];
    }
    return { id: i + 1, dateCreate: `${date}T10:00:00Z`, dateGraph: `${date}T00:00:00Z`, dataJson: { [group]: { times } } };
  });
  return { 'hydra:member': member, 'hydra:totalItems': member.length };
}

/** Слоти з людського опису: slots('06:00-09:30', '~05:30-06:00') — '~' = перемикання. */
function slots(...ranges) {
  const a = Array(48).fill('0');
  const idx = (hm) => (hm === '24:00' ? 48 : Number(hm.slice(0, 2)) * 2 + (hm.slice(3) === '30' ? 1 : 0));
  for (let r of ranges) {
    const grey = r.startsWith('~');
    if (grey) r = r.slice(1);
    const [from, to] = r.split('-');
    for (let i = idx(from); i < idx(to); i++) a[i] = grey ? '2' : '1';
  }
  return a.join('');
}

module.exports = { loadGas, graphResponse, slots };
