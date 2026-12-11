/**
 * Чиста логіка графіка (без звернень до сервісів Apps Script) — покрита тестами.
 *
 * День = рядок із 48 символів, по одному на півгодинний слот (00:00, 00:30 … 23:30):
 *   '0' — світло є, '1' — відключення, '2' — «час на перемикання» (можлива відсутність світла).
 * У API TOE це значення "0", "1" і "10".
 *
 * Час — настінний київський: { date: 'yyyy-MM-dd', min: хвилини від півночі }.
 */

var SLOTS = 48;
var SLOT_MIN = 30;
var ALL_ON = new Array(SLOTS + 1).join('0');

/** dataJson[group].times → рядок із 48 символів. */
function normalizeTimes(times) {
  var out = '';
  for (var i = 0; i < SLOTS; i++) {
    var v = times ? String(times[slotHm(i)] == null ? '0' : times[slotHm(i)]) : '0';
    out += v === '1' ? '1' : v === '10' ? '2' : '0';
  }
  return out;
}

/** Відповідь /a_gpv_g → { 'yyyy-MM-dd': { slots, dateCreate } }. */
function parseGraphs(json, group) {
  var out = {};
  var members = (json && json['hydra:member']) || [];
  members.forEach(function (m) {
    var date = String(m.dateGraph || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    var g = groupData(m.dataJson, group);
    var prev = out[date];
    var rec = { slots: g ? normalizeTimes(g.times) : ALL_ON, dateCreate: String(m.dateCreate || '') };
    // кілька версій на одну дату — беремо найновішу
    if (!prev || rec.dateCreate > prev.dateCreate) out[date] = rec;
  });
  return out;
}

/** Черга без суфікса підчерги: '1.2#Пд' → '1.2'. */
function groupBase(group) {
  return String(group || '').split('#')[0].trim();
}

/**
 * dataJson[черга]; ключ може мати суфікс ('1.2#Пд' з грудня 2026) — як і сайт, порівнюємо частину до '#'.
 */
function groupData(dataJson, group) {
  if (!dataJson) return null;
  if (dataJson[group]) return dataJson[group];
  var base = groupBase(group);
  var key = Object.keys(dataJson).filter(function (k) { return groupBase(k) === base; })[0];
  return key ? dataJson[key] : null;
}

function slotHm(i) {
  return pad2(Math.floor(i / 2)) + ':' + (i % 2 ? '30' : '00');
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

/** Хвилини від півночі → 'ГГ:ХХ' (24:00 для кінця доби). */
function hmOf(min) {
  return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60);
}

function addDays(date, n) {
  var d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayDiff(from, to) {
  return Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000);
}

/**
 * Неперервна шкала з відомих днів, що йдуть поспіль і містять сьогодні.
 * → { base: перша дата, slots: рядок 48×N } або null, якщо на сьогодні графіка немає.
 */
function buildTimeline(days, today) {
  if (!days || !days[today]) return null;
  var base = today;
  while (days[addDays(base, -1)]) base = addDays(base, -1);
  var slots = '';
  for (var d = base; days[d]; d = addDays(d, 1)) slots += days[d].slots;
  return { base: base, slots: slots };
}

/**
 * Блоки відключень: суцільні відрізки ненульових слотів.
 * start/end — межі всього блоку (з перемиканням), hardStart/hardEnd — межі '1' (null, якщо лише '2').
 * Індекси — слоти від початку рядка, end виключно.
 */
function findBlocks(slots) {
  var blocks = [];
  var i = 0;
  while (i < slots.length) {
    if (slots.charAt(i) === '0') { i++; continue; }
    var b = { start: i, end: i, hardStart: null, hardEnd: null };
    while (i < slots.length && slots.charAt(i) !== '0') {
      if (slots.charAt(i) === '1') {
        if (b.hardStart === null) b.hardStart = i;
        b.hardEnd = i + 1;
      }
      i++;
    }
    b.end = i;
    blocks.push(b);
  }
  return blocks;
}

/** Текст відрізка одного дня: '06:00–09:30'; лише перемикання — '~05:30–06:00'. */
function blockText(b) {
  if (b.hardStart === null) return '~' + hmOf(b.start * SLOT_MIN) + '–' + hmOf(b.end * SLOT_MIN);
  return hmOf(b.hardStart * SLOT_MIN) + '–' + hmOf(b.hardEnd * SLOT_MIN);
}

/** Підсумок дня: '06:00–09:30, 15:30–19:00' або 'без відключень'. */
function daySummary(slots) {
  var blocks = findBlocks(slots);
  if (!blocks.length) return 'без відключень';
  return blocks.map(blockText).join(', ');
}

/** Години без світла за день (лише '1'). */
function offHours(slots) {
  var n = 0;
  for (var i = 0; i < slots.length; i++) if (slots.charAt(i) === '1') n++;
  return n / 2;
}

/** Опис зміни графіка дня (для історії): що було і що стало. */
function changeSummary(before, after) {
  var was = daySummary(before);
  var now = daySummary(after);
  if (was === now) return 'Змінились вікна перемикання. Графік: ' + now;
  return 'Було: ' + was + '. Стало: ' + now;
}

/**
 * Відрізки дня від слоту from: те, що вже йде, — 'зараз–18:00'; минуле відкидаємо.
 * '' — від from відключень немає.
 */
function aheadText(slots, from) {
  return findBlocks(slots).map(function (b) {
    if (b.hardStart === null) {
      if (b.end <= from) return '';
      return b.start <= from ? '~зараз–' + hmOf(b.end * SLOT_MIN) : blockText(b);
    }
    if (b.hardEnd <= from) return '';
    return b.hardStart <= from ? 'зараз–' + hmOf(b.hardEnd * SLOT_MIN) : blockText(b);
  }).filter(Boolean).join(', ');
}

/**
 * «Було / Стало» для пуша — лише від теперішнього моменту (минуле нікого не цікавить).
 * fromMin — поточна хвилина для сьогоднішнього дня, null — для майбутнього дня (весь день).
 * Повертає null, якщо від fromMin нічого не змінилось.
 */
function aheadSummary(before, after, fromMin) {
  var from = fromMin === null ? 0 : Math.floor(fromMin / SLOT_MIN);
  before = before || '';
  if (before.slice(from) === after.slice(from)) return null;
  var was = aheadText(before, from) || 'без відключень';
  var now = aheadText(after, from) || 'без відключень';
  if (was === now) return 'Змінились вікна перемикання. Графік: ' + now;
  return 'Було: ' + was + '. Стало: ' + now;
}

/** '1 год 30 хв', '45 хв', '2 год'. */
function durationText(min) {
  min = Math.max(0, Math.round(min));
  var h = Math.floor(min / 60);
  var m = min % 60;
  if (!h) return m + ' хв';
  return h + ' год' + (m ? ' ' + m + ' хв' : '');
}

/** Абсолютний слот шкали → { date, hm } з урахуванням переходу через північ. */
function slotPoint(base, idx) {
  var dayN = Math.floor(idx / SLOTS);
  return { date: addDays(base, dayN), hm: hmOf((idx - dayN * SLOTS) * SLOT_MIN) };
}

/** 'ГГ:ХХ' або 'ГГ:ХХ завтра' відносно сьогодні. */
function pointText(p, today) {
  var d = dayDiff(today, p.date);
  return p.hm + (d === 1 ? ' завтра' : d === -1 ? ' вчора' : d ? ' (' + p.date + ')' : '');
}

/**
 * Які сповіщення «скоро відключення» / «світло має з'явитися» пора слати.
 * subs: [{ id, endpoint, leads: [хв], grey, restore }] (id — короткий ключ для sent); sent: { key: true }; now: { date, min }.
 * → [{ endpoint, keys: [..], payload }] — по одному на підписку й подію; keys позначити надісланими.
 */
function dueAlerts(days, subs, now, sent) {
  var tl = buildTimeline(days, now.date);
  if (!tl) return [];
  var nowAbs = dayDiff(tl.base, now.date) * 1440 + now.min;
  var total = tl.slots.length;
  var blocks = findBlocks(tl.slots);
  var out = [];

  subs.forEach(function (sub) {
    var leads = (sub.leads || []).filter(function (l) { return l > 0; });
    blocks.forEach(function (b) {
      var hardText = b.hardStart === null ? null :
        pointText(slotPoint(tl.base, b.hardStart), now.date) + '–' + pointText(slotPoint(tl.base, b.hardEnd), now.date);

      // ---- скоро відключення ----
      var anchor = null;
      var kind = 'off';
      if (sub.grey && b.start < (b.hardStart === null ? Infinity : b.hardStart)) {
        anchor = b.start;
        kind = b.hardStart === null ? 'maybe' : 'switch';
      } else if (b.hardStart !== null) {
        anchor = b.hardStart;
      }
      if (anchor !== null) {
        var at = anchor * SLOT_MIN;
        var point = slotPoint(tl.base, anchor);
        var due = [];
        leads.forEach(function (l) {
          var key = (sub.id || sub.endpoint) + '|' + kind + '|' + point.date + ' ' + point.hm + '|' + l;
          if (at - l <= nowAbs && nowAbs < at && !sent[key]) due.push(key);
        });
        if (due.length) {
          var left = durationText(at - nowAbs);
          var startText = pointText(point, now.date);
          var payload;
          if (kind === 'off') {
            payload = { title: '⚡ Відключення через ' + left, body: 'За графіком без світла ' + hardText };
          } else if (kind === 'switch') {
            payload = { title: '⚡ Можливе відключення через ' + left, body: 'Перемикання з ' + startText + ', за графіком без світла ' + hardText };
          } else {
            payload = {
              title: 'Можливе відключення через ' + left,
              body: 'Час на перемикання ' + startText + '–' + pointText(slotPoint(tl.base, b.end), now.date)
            };
          }
          payload.tag = 'soon-' + point.date + '-' + point.hm;
          payload.url = './?open=now';
          out.push({ endpoint: sub.endpoint, keys: due, payload: payload, point: point });
        }
      }

      // ---- світло має з'явитися ----
      if (sub.restore && b.hardEnd !== null && b.end < total) {
        var endAt = b.hardEnd * SLOT_MIN;
        var endPoint = slotPoint(tl.base, b.hardEnd);
        var rkey = (sub.id || sub.endpoint) + '|restore|' + endPoint.date + ' ' + endPoint.hm;
        if (endAt <= nowAbs && nowAbs < endAt + 15 && !sent[rkey]) {
          var body = 'За графіком відключення закінчилось о ' + endPoint.hm;
          if (b.end > b.hardEnd) body += ' (перемикання до ' + slotPoint(tl.base, b.end).hm + ')';
          out.push({
            endpoint: sub.endpoint,
            keys: [rkey],
            payload: { title: '💡 Світло має з\'явитися', body: body, tag: 'restore-' + endPoint.date + '-' + endPoint.hm, url: './?open=now' }
          });
        }
      }
    });
  });
  return out;
}

/** Стан слоту на київський момент {date, hm} у днях days: '0' | '1' | '2' | null (дня немає). */
function slotAt(days, date, hm) {
  var d = days && days[date];
  if (!d) return null;
  var p = hm.split(':');
  return d.slots.charAt(Math.floor((Number(p[0]) * 60 + Number(p[1])) / SLOT_MIN));
}

/**
 * Чи зміна графіка робить відключення «вже зараз» для пристрою — коли звичайне попередження за N хв
 * вже не встигне (або взагалі не спрацює, бо початок у минулому).
 *   'off'  — за новим графіком світла вже немає, а за старим було;
 *   'soon' — нове/перенесене відключення почнеться раніше, ніж найбільший обраний запас sub.leads.
 * Повертає null або { kind, date, title, body, keys } — keys: ключі SENT, щоб alertTick не дублював.
 */
function urgentChange(oldDays, newDays, sub, now) {
  var tl = buildTimeline(newDays, now.date);
  if (!tl) return null;
  var nowAbs = dayDiff(tl.base, now.date) * 1440 + now.min;
  var b = findBlocks(tl.slots).filter(function (x) { return x.hardStart !== null && x.hardEnd * SLOT_MIN > nowAbs; })[0];
  if (!b) return null;
  var startP = slotPoint(tl.base, b.hardStart);
  var endP = slotPoint(tl.base, b.hardEnd);
  var open = b.hardEnd >= tl.slots.length;
  var endText = (open ? 'щонайменше до ' : 'до ') + pointText(endP, now.date);
  var range = pointText(startP, now.date) + '–' + pointText(endP, now.date);
  var start = b.hardStart * SLOT_MIN;

  if (start <= nowAbs) {
    var nowP = { date: now.date, hm: hmOf(Math.floor(now.min / SLOT_MIN) * SLOT_MIN) };
    if (slotAt(oldDays, nowP.date, nowP.hm) === '1') return null; // і раніше світла не мало бути
    return {
      kind: 'off',
      date: startP.date,
      title: '⚡ Графік змінено — світла вже немає',
      body: 'За новим графіком без світла ' + endText,
      keys: []
    };
  }

  var leads = (sub.leads || []).filter(function (l) { return l > 0; });
  var inMin = start - nowAbs;
  if (!leads.length || inMin >= Math.max.apply(null, leads)) return null; // звичайне попередження встигне
  // те саме відключення вже було в старому графіку — попередження йде своїм ходом
  var prevStart = slotAt(oldDays, startP.date, startP.hm);
  var before = slotPoint(tl.base, b.hardStart - 1);
  if (prevStart === '1' && slotAt(oldDays, before.date, before.hm) !== '1') return null;

  var id = sub.id || sub.endpoint;
  var keys = [];
  var anchors = [['off', startP]];
  if (b.start < b.hardStart) anchors.push(['switch', slotPoint(tl.base, b.start)]);
  anchors.forEach(function (a) {
    leads.forEach(function (l) { keys.push(id + '|' + a[0] + '|' + a[1].date + ' ' + a[1].hm + '|' + l); });
  });
  return {
    kind: 'soon',
    date: startP.date,
    title: '⚡ Графік змінено — відключення через ' + durationText(inMin),
    body: 'За новим графіком без світла ' + range,
    keys: keys
  };
}

// ---------- тихі години ----------

var QUIET_DEFAULT = '00:00-07:00';

/** Тихі години з рядка PushSubs: '' (не задано) → типові 00:00–07:00, 'off' → немає. → { from, to } у хвилинах або null. */
function quietOf(v) {
  v = String(v === undefined || v === null ? '' : v).trim();
  if (v === 'off') return null;
  var m = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(v || QUIET_DEFAULT) || /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(QUIET_DEFAULT);
  var from = Number(m[1]) * 60 + Number(m[2]);
  var to = Number(m[3]) * 60 + Number(m[4]);
  return from === to ? null : { from: from, to: to };
}

/** Чи хвилина доби min — у тихих годинах q (можуть переходити через північ). */
function inQuiet(q, min) {
  if (!q) return false;
  return q.from < q.to ? min >= q.from && min < q.to : min >= q.from || min < q.to;
}

/** Найближчий кінець тихих годин після (або в) моменту now — { date, min }. */
function quietEnd(q, now) {
  var date = now.min < q.to ? now.date : addDays(now.date, 1);
  return { date: date, min: q.to };
}

/** Ранковий підсумок після тихих годин: що зараз і які відключення далі сьогодні. */
function morningText(days, now) {
  var d = days && days[now.date];
  if (!d) return 'Графіка на сьогодні поки немає.';
  var ahead = aheadText(d.slots, Math.floor(now.min / SLOT_MIN));
  return ahead ? 'Відключення далі: ' + ahead : 'Сьогодні більше відключень немає.';
}
