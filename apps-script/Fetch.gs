/**
 * Забирання графіка з api-poweron.toe.com.ua і пуші про зміни.
 *
 * Тригер fetchTick (раз на 5 хв):
 *  - тягне графік черги на сьогодні й завтра (той самий запит, що й сайт poweron.toe.com.ua);
 *  - нова дата (зазвичай завтра) → пуш «Графік на завтра» (підписки з tomorrow);
 *  - змінились слоти відомої дати → пуш «Графік змінено» з тим, що було і стало (підписки з changes);
 *  - раз на добу перевіряє, чи не змінилась черга будинку;
 *  - кожен запуск пише рядок у SyncLog (зберігаємо SYNC_LOG_DAYS днів);
 *  - після FAIL_ALERT_AFTER невдач поспіль — пуш «графік не оновлюється» (підписки з sync), після відновлення — «знову оновлюється».
 */

var TOE_API = 'https://api-poweron.toe.com.ua/api';
var FAIL_ALERT_AFTER = 3; // ≈ 15 хв невдач поспіль
var SYNC_LOG_DAYS = 7;
var CHANGES_MAX = 300;

function fetchTick() {
  return withLock(function () { return fetchAndDiff(new Date()); });
}

/** Повертає список подій (для тестів і логів). */
function fetchAndDiff(now) {
  var addr = address();
  var st = loadState();
  var k = kyivNow(now);
  var today = k.date;
  var events = [];

  if (st.groupCheckedDate !== today) {
    try {
      var ev = checkGroup(addr, st, today);
      if (ev) {
        events.push(ev);
        addr = address();
      }
    } catch (e) {
      console.warn('перевірка черги: ' + e.message);
    }
  }

  var parsed;
  var t0 = Date.now();
  try {
    parsed = fetchGraphs(addr, today);
  } catch (e) {
    st.lastFetchAt = nowIso();
    st.errorCount = (st.errorCount || 0) + 1;
    st.lastError = e.message;
    if (!st.failingSince) st.failingSince = st.lastFetchAt;
    saveState(st);
    logSync({ at: st.lastFetchAt, ok: false, code: e.code || '', ms: Date.now() - t0, group: addr.group, days: '', events: '', error: e.message });
    if (st.errorCount === FAIL_ALERT_AFTER) {
      broadcast(function (s) { return s.sync && !inQuiet(quietOf(s.quiet), k.min); }, syncDownPayload(st));
    }
    console.warn('графік: ' + e.message);
    return [{ kind: 'error', error: e.message }];
  }
  var fetchMs = Date.now() - t0;

  var first = !st.days;
  st.days = st.days || {};
  var oldDays = JSON.parse(JSON.stringify(st.days));
  st.group = addr.group;
  var stamp = nowIso();
  Object.keys(parsed).sort().forEach(function (date) {
    if (date < today) return;
    var cur = parsed[date];
    var prev = st.days[date];
    if (!prev) {
      if (!first) events.push({ kind: date > today ? 'tomorrow' : 'new', date: date, before: '', after: cur.slots });
    } else if (prev.slots !== cur.slots) {
      events.push({ kind: 'changed', date: date, before: prev.slots, after: cur.slots });
    }
    st.days[date] = {
      slots: cur.slots,
      dateCreate: cur.dateCreate,
      // коли ця версія з'явилась у нас
      since: prev && prev.slots === cur.slots ? prev.since || stamp : stamp
    };
  });
  // зберігаємо лише вчора…завтра (вчора — щоб відключення через північ склеювалось)
  var yesterday = addDays(today, -1);
  Object.keys(st.days).forEach(function (d) { if (d < yesterday) delete st.days[d]; });

  var hadErrors = (st.errorCount || 0) >= FAIL_ALERT_AFTER;
  var failingSince = st.failingSince;
  st.lastFetchAt = stamp;
  st.lastOkAt = stamp;
  st.errorCount = 0;
  st.lastError = '';
  delete st.failingSince;
  saveState(st);

  logSync({
    at: stamp, ok: true, code: 200, ms: fetchMs, group: addr.group,
    days: Object.keys(parsed).sort().map(function (d) { return d + ' ' + parsed[d].dateCreate; }).join('; '),
    events: events.map(function (ev) { return ev.kind + (ev.date ? ' ' + ev.date : ''); }).join('; '),
    error: ''
  });

  if (hadErrors) {
    broadcast(function (s) { return s.sync && !inQuiet(quietOf(s.quiet), k.min); }, {
      title: '✅ Графік знову оновлюється',
      body: 'Зв\'язок із сайтом обленерго відновився' + (failingSince ? ' (збій тривав ' + durationText((Date.parse(stamp) - Date.parse(failingSince)) / 60000) + ')' : '') + '.',
      tag: 'sync',
      url: './?open=now'
    });
  }

  var graphEvents = events.filter(function (ev) { return ev.kind !== 'group'; });
  var log = graphEvents.map(function (ev) {
    return { at: stamp, date: ev.date, kind: ev.kind, before: ev.before, after: ev.after, summary: ev.kind === 'changed' ? changeSummary(ev.before, ev.after) : eventPayload(ev, k).body };
  });
  if (graphEvents.length) sendChangePushes(graphEvents, oldDays, st.days, k);
  if (log.length) {
    appendRows('Changes', log);
    // журнал не росте безкінечно (і лишається в межах рядків із текстовим форматом)
    var all = readTable('Changes');
    if (all.length > CHANGES_MAX + 100) writeTable('Changes', all.slice(-CHANGES_MAX));
  }
  return events;
}

/** Пуш про подію графіка; k — поточний київський момент. null — нема про що писати (змінилось лише минуле). */
function eventPayload(ev, k) {
  var today = k.date;
  var dayWord = ev.date === today ? 'сьогодні' : ev.date === addDays(today, 1) ? 'завтра' : ev.date;
  var summary = daySummary(ev.after);
  var hours = offHours(ev.after);
  var withHours = summary + (hours ? ' (' + hoursText(hours) + ' без світла)' : '');
  if (ev.kind === 'changed') {
    var body = aheadSummary(ev.before, ev.after, ev.date === today ? k.min : null);
    if (body === null) return null;
    return { title: '🔄 Графік на ' + dayWord + ' змінено', body: body, tag: 'graph-' + ev.date, url: './?open=now' };
  }
  return { title: '📅 Графік на ' + dayWord, body: hours || summary !== 'без відключень' ? withHours : 'Відключень не заплановано', tag: 'graph-' + ev.date, url: './?open=now' };
}

function hoursText(h) {
  var whole = Math.floor(h);
  var half = h - whole >= 0.5;
  if (!whole) return '30 хв';
  return whole + (half ? ',5' : '') + ' год';
}

/** GET /a_gpv_g для черги адреси → { date: { slots, dateCreate } }. */
function fetchGraphs(addr, today) {
  var path = addr.cityId + '/' + addr.streetId + '/' + addr.building;
  var params = {
    before: addDays(today, 1) + 'T12:00:00+00:00',
    after: today + 'T00:00:00+00:00',
    group: addr.group,
    time: path.replace(/\//g, ''),
    _: String(Date.now()) // повз кеш CDN (max-age=900)
  };
  var json = getJson('/a_gpv_g?' + query(params), {
    'X-debug-key': Utilities.base64Encode(path, Utilities.Charset.UTF_8)
  });
  // графіків на ці дати не опубліковано: сайт віддає member: null (а не []) і totalItems: 0 — це не збій
  if (json && json['hydra:member'] === null && json['hydra:totalItems'] === 0) return {};
  if (!json || !Array.isArray(json['hydra:member'])) throw new Error('неочікувана відповідь API');
  return parseGraphs(json, addr.group);
}

/** Раз на добу: чи не перенесли будинок в іншу чергу. Повертає подію або null. */
function checkGroup(addr, st, today) {
  var json = getJson('/pw-accounts/building-names?' + query({ cityId: addr.cityId, streetId: addr.streetId }), {});
  st.groupCheckedDate = today;
  var list = (json && json.buildingNames) || [];
  var b = list.filter(function (x) { return String(x.buildingName) === addr.building; })[0];
  var g = b && String(b.chergGpv || '');
  if (!g || !/^\d+(\.\d+)?(#.*)?$/.test(g)) return null;
  g = groupBase(g); // '1.2#Пд' → '1.2': суфікс — лише позначка підчерги, запит і так за базовою чергою
  if (g === groupBase(addr.group)) return null;
  PropertiesService.getScriptProperties().setProperty('GROUP', g);
  broadcast(function () { return true; }, {
    title: '⚙️ Змінилась черга',
    body: 'Будинок тепер у черзі ' + g + ' (була ' + addr.group + ').',
    tag: 'group',
    url: './?open=now'
  });
  return { kind: 'group', from: addr.group, to: g };
}

function getJson(pathAndQuery, headers) {
  var res = UrlFetchApp.fetch(TOE_API + pathAndQuery, { headers: headers, muteHttpExceptions: true, followRedirects: true });
  var code = res.getResponseCode();
  if (code !== 200) {
    var err = new Error('HTTP ' + code);
    err.code = code;
    throw err;
  }
  try {
    return JSON.parse(res.getContentText());
  } catch (e) {
    throw new Error('відповідь не JSON');
  }
}

function query(params) {
  return Object.keys(params).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
}

/** Ручна перевірка з редактора: чи пускає API запити з серверів Google. */
function debugFetch() {
  var addr = address();
  var today = kyivNow(new Date()).date;
  var g = fetchGraphs(addr, today);
  Object.keys(g).forEach(function (d) { Logger.log(d + ': ' + daySummary(g[d].slots) + '  [' + g[d].slots + ']'); });
  return g;
}

function syncDownPayload(st) {
  var since = st.failingSince ? Utilities.formatDate(new Date(st.failingSince), Session.getScriptTimeZone(), 'HH:mm') : '';
  var last = st.lastOkAt ? Utilities.formatDate(new Date(st.lastOkAt), Session.getScriptTimeZone(), 'HH:mm') : '';
  return {
    title: '⚠️ Графік не оновлюється',
    body: 'Сайт обленерго не відповідає' + (since ? ' з ' + since : '') + ' (' + st.lastError + ').' +
      (last ? ' Показуємо графік, отриманий о ' + last + ' — зміни можемо пропустити.' : ''),
    tag: 'sync',
    url: './?open=now'
  };
}

/** Рядок журналу синхронізацій; старші за SYNC_LOG_DAYS — прибираємо (не частіше разу на ~добу). */
function logSync(row) {
  try {
    appendRows('SyncLog', [row]);
    var perDay = 24 * 60 / 5;
    if (getSheet('SyncLog').getLastRow() > perDay * (SYNC_LOG_DAYS + 1)) {
      var cutoff = new Date(Date.parse(row.at) - SYNC_LOG_DAYS * 86400000).toISOString();
      writeTable('SyncLog', readTable('SyncLog').filter(function (r) { return r.at >= cutoff; }));
    }
  } catch (e) {
    console.warn('SyncLog: ' + e.message);
  }
}
