/**
 * Забирання графіка з api-poweron.toe.com.ua і пуші про зміни.
 *
 * Тригер fetchTick (раз на 5 хв):
 *  - тягне графік черги на сьогодні й завтра (той самий запит, що й сайт poweron.toe.com.ua);
 *  - нова дата (зазвичай завтра) → пуш «Графік на завтра» (підписки з tomorrow);
 *  - змінились слоти відомої дати → пуш «Графік змінено» з тим, що було і стало (підписки з changes);
 *  - раз на добу перевіряє, чи не змінилась черга будинку;
 *  - після FAIL_ALERT_AFTER невдач поспіль — один пуш «не вдається отримати графік».
 */

var TOE_API = 'https://api-poweron.toe.com.ua/api';
var FAIL_ALERT_AFTER = 6; // ≈ 30 хв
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
  try {
    parsed = fetchGraphs(addr, today);
  } catch (e) {
    st.lastFetchAt = nowIso();
    st.errorCount = (st.errorCount || 0) + 1;
    st.lastError = e.message;
    saveState(st);
    if (st.errorCount === FAIL_ALERT_AFTER) {
      broadcast(function () { return true; }, {
        title: '⚠️ Не вдається отримати графік',
        body: 'Сайт обленерго не відповідає вже ~30 хв. Остання помилка: ' + e.message,
        tag: 'fetch-error'
      });
    }
    console.warn('графік: ' + e.message);
    return [{ kind: 'error', error: e.message }];
  }

  var first = !st.days;
  st.days = st.days || {};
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
  st.lastFetchAt = stamp;
  st.lastOkAt = stamp;
  st.errorCount = 0;
  st.lastError = '';
  saveState(st);

  if (hadErrors) {
    broadcast(function () { return true; }, { title: '✅ Графік знову оновлюється', body: 'Зв\'язок із сайтом обленерго відновився.', tag: 'fetch-error' });
  }

  var log = [];
  events.forEach(function (ev) {
    if (ev.kind === 'group') return;
    var p = eventPayload(ev, today);
    log.push({ at: stamp, date: ev.date, kind: ev.kind, before: ev.before, after: ev.after, summary: p.body });
    var flag = ev.kind === 'tomorrow' ? 'tomorrow' : 'changes';
    broadcast(function (s) { return s[flag]; }, p);
  });
  if (log.length) {
    appendRows('Changes', log);
    // журнал не росте безкінечно (і лишається в межах рядків із текстовим форматом)
    var all = readTable('Changes');
    if (all.length > CHANGES_MAX + 100) writeTable('Changes', all.slice(-CHANGES_MAX));
  }
  return events;
}

function eventPayload(ev, today) {
  var dayWord = ev.date === today ? 'сьогодні' : ev.date === addDays(today, 1) ? 'завтра' : ev.date;
  var summary = daySummary(ev.after);
  var hours = offHours(ev.after);
  var withHours = summary + (hours ? ' (' + hoursText(hours) + ' без світла)' : '');
  if (ev.kind === 'changed') {
    return { title: '🔄 Графік на ' + dayWord + ' змінено', body: changeSummary(ev.before, ev.after), tag: 'graph-' + ev.date, url: './?open=now' };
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
  if (!g || !/^\d+(\.\d+)?$/.test(g) || g === addr.group) return null;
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
  if (code !== 200) throw new Error('HTTP ' + code);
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
