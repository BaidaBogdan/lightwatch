/**
 * Пуш-сповіщення (Web Push; на iPhone — для апки з початкового екрана, iOS 16.4+).
 *
 * Підписка = пристрій (рядок PushSubs). Налаштування кожного пристрою:
 *   leads    — за скільки хвилин попереджати про відключення ('15,60');
 *   changes  — зміни графіка (сьогодні й завтра);
 *   tomorrow — поява графіка на завтра;
 *   grey     — враховувати «час на перемикання» (попереджати від його початку, м'якший текст);
 *   restore  — «світло має з'явитися» в кінці відключення;
 *   sync     — збій синхронізації з сайтом обленерго (≈15 хв) і відновлення;
 *   quiet    — тихі години 'ГГ:ХХ-ГГ:ХХ' ('' = типові 00:00–07:00, 'off' = вимкнено): у цей час пушів немає,
 *              а якщо вночі змінився графік або попередження стосувалось ранку — по завершенні приходить підсумок.
 *
 * alertTick (щохвилини) читає лише кешований STATE — без запитів до сайту обленерго.
 * Шифрування і підпис — WebPush.gs (згенерований файл).
 */

var LEAD_CHOICES = [5, 10, 15, 30, 60, 120];

// ---------- API ----------

function actionPushKey() {
  return { publicKey: vapidKeys().publicKey };
}

/** { subscription: {endpoint, keys:{p256dh, auth}}, name, leads: [хв], changes, tomorrow, grey, restore, sync, app_url? } */
function actionSubscribePush(req) {
  var sub = req.subscription || {};
  var endpoint = requireString(sub.endpoint, 'subscription.endpoint');
  if (!/^https:\/\//.test(endpoint)) throw new ApiError('Некоректний endpoint');
  var keys = sub.keys || {};
  var p256dh = requireString(keys.p256dh, 'subscription.keys.p256dh');
  var auth = requireString(keys.auth, 'subscription.keys.auth');
  var leads = parseLeads(req.leads);
  var name = str(req.name).slice(0, 40);
  if (/^https:\/\//.test(str(req.app_url))) {
    var props = PropertiesService.getScriptProperties();
    if (!props.getProperty('VAPID_SUBJECT')) props.setProperty('VAPID_SUBJECT', str(req.app_url));
  }
  return withLock(function () {
    var existing = readTable('PushSubs').filter(function (r) { return r.endpoint === endpoint; })[0];
    var row = {
      endpoint: endpoint, p256dh: p256dh, auth: auth, name: name,
      leads: leads.join(','),
      changes: req.changes !== false,
      tomorrow: req.tomorrow !== false,
      grey: req.grey === true,
      restore: req.restore === true,
      sync: req.sync !== false,
      quiet: req.quiet === undefined ? (existing ? existing.quiet || '' : '') : parseQuiet(req.quiet),
      created_at: existing ? existing.created_at : nowIso()
    };
    replaceWhere('PushSubs', function (r) { return r.endpoint === endpoint; }, [row]);
    return subPrefs(row);
  });
}

function actionUnsubscribePush(req) {
  var endpoint = requireString(req.endpoint, 'endpoint');
  return withLock(function () {
    replaceWhere('PushSubs', function (r) { return r.endpoint === endpoint; }, []);
    return { deleted: true };
  });
}

/** Налаштування цього пристрою з сервера (null — не підписаний). */
function actionGetPushPrefs(req) {
  var endpoint = requireString(req.endpoint, 'endpoint');
  var row = readTable('PushSubs').filter(function (r) { return r.endpoint === endpoint; })[0];
  return row ? subPrefs(row) : null;
}

/** Тестовий пуш на цей пристрій: що зараз і що далі. */
function actionTestPush(req) {
  var endpoint = requireString(req.endpoint, 'endpoint');
  var sub = readTable('PushSubs').filter(function (r) { return r.endpoint === endpoint; })[0];
  if (!sub) throw new ApiError('Цей пристрій не підписаний на сповіщення');
  var code = sendPush(sub, { title: 'Тест LightWatch 💡', body: statusLine(new Date()), tag: 'test', url: './?open=now' });
  if (code >= 400) throw new ApiError('Сервіс пушів відповів ' + code);
  return { status: code };
}

// ---------- тригер ----------

function alertTick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 0; // fetchTick ще працює — наступної хвилини
  try {
    return sendDueAlerts(new Date());
  } finally {
    lock.releaseLock();
  }
}

/** Розсилає попередження, час яких настав. Повертає к-сть надісланих. */
function sendDueAlerts(now) {
  var st = loadState();
  if (!st.days) return 0;
  var k0 = kyivNow(now);
  var digests = sendMorningDigests(st, k0);
  var subs = readTable('PushSubs').map(function (r) {
    return { id: subId(r.endpoint), endpoint: r.endpoint, row: r, leads: splitLeads(r.leads), grey: r.grey, restore: r.restore };
  }).filter(function (s) { return s.leads.length || s.restore; });
  if (!subs.length) return digests;

  var k = kyivNow(now);
  var props = PropertiesService.getScriptProperties();
  var sent = {};
  try { sent = JSON.parse(props.getProperty('SENT') || '{}'); } catch (e) { sent = {}; }

  var due = dueAlerts(st.days, subs, k, sent);
  if (!due.length) return digests;

  var byEndpoint = {};
  subs.forEach(function (s) { byEndpoint[s.endpoint] = s.row; });
  var gone = {};
  var count = digests;
  var missed = loadMissed();
  var missedBefore = JSON.stringify(missed);
  due.forEach(function (a) {
    a.keys.forEach(function (key) { sent[key] = k.date; });
    if (gone[a.endpoint]) return;
    var q = quietOf(byEndpoint[a.endpoint].quiet);
    if (inQuiet(q, k.min)) {
      // попередження про відключення після тихих годин — нагадаємо в ранковому підсумку
      var end = quietEnd(q, k);
      if (a.point && (a.point.date > end.date || (a.point.date === end.date && hmMin(a.point.hm) >= end.min))) missed[a.endpoint] = true;
      return;
    }
    var code = sendPush(byEndpoint[a.endpoint], a.payload);
    if (code === 404 || code === 410) gone[a.endpoint] = true;
    else if (code < 400) count++;
    else console.warn('push ' + code);
  });

  // прибираємо старі ключі
  var keep = addDays(k.date, -2);
  Object.keys(sent).forEach(function (key) { if (sent[key] < keep) delete sent[key]; });
  props.setProperty('SENT', JSON.stringify(sent));
  if (JSON.stringify(missed) !== missedBefore) saveMissed(missed);
  removeGone(gone);
  return count;
}

/** По завершенні тихих годин — підсумок тим, кому вночі не надіслали важливе. */
function sendMorningDigests(st, k) {
  var missed = loadMissed();
  var ids = Object.keys(missed);
  if (!ids.length) return 0;
  var rows = readTable('PushSubs');
  var gone = {};
  var count = 0;
  rows.forEach(function (r) {
    if (!missed[r.endpoint] || inQuiet(quietOf(r.quiet), k.min)) return;
    delete missed[r.endpoint];
    var code = sendPush(r, { title: '🌅 Графік на сьогодні', body: morningText(st.days, k), tag: 'graph-' + k.date, url: './?open=now' });
    if (code === 404 || code === 410) gone[r.endpoint] = true;
    else if (code < 400) count++;
  });
  // підписки, яких уже немає
  ids.forEach(function (id) { if (!rows.some(function (r) { return r.endpoint === id; })) delete missed[id]; });
  saveMissed(missed);
  removeGone(gone);
  return count;
}

function hmMin(hm) {
  return Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
}

/**
 * Пуші про зміни графіка — окремо для кожного пристрою.
 * Якщо зміна робить відключення «вже зараз» (urgentChange), пристрій отримує один термінований пуш
 * замість звичайного «графік змінено» на ту дату — навіть коли «Зміни графіка» вимкнені, але є попередження.
 */
function sendChangePushes(events, oldDays, newDays, k) {
  var today = k.date;
  var rows = readTable('PushSubs');
  var props = PropertiesService.getScriptProperties();
  var sent = {};
  try { sent = JSON.parse(props.getProperty('SENT') || '{}'); } catch (e) { sent = {}; }
  var gone = {};
  var missed = loadMissed();
  rows.forEach(function (r) {
    var sub = { id: subId(r.endpoint), endpoint: r.endpoint, leads: splitLeads(r.leads), grey: r.grey };
    var u = r.changes || sub.leads.length ? urgentChange(oldDays, newDays, sub, k) : null;
    var out = [];
    if (u) {
      var same = events.filter(function (ev) { return ev.date === u.date && ev.kind === 'changed'; })[0];
      var diff = same ? aheadSummary(same.before, same.after, same.date === today ? k.min : null) : null;
      var body = u.body + (diff ? '. ' + diff : '');
      out.push({ title: u.title, body: body, tag: 'graph-' + u.date, url: './?open=now' });
      u.keys.forEach(function (key) { sent[key] = today; });
    }
    events.forEach(function (ev) {
      if (u && ev.date === u.date && ev.kind !== 'tomorrow') return; // уже в терміновому пуші
      if (!r[ev.kind === 'tomorrow' ? 'tomorrow' : 'changes']) return;
      var p = eventPayload(ev, k);
      if (p) out.push(p);
    });
    if (out.length && inQuiet(quietOf(r.quiet), k.min)) {
      missed[r.endpoint] = true; // розповімо по завершенні тихих годин
      return;
    }
    mergeSoonAlert(out, newDays, sub, k, sent);
    out.forEach(function (p) {
      if (gone[r.endpoint]) return;
      var code = sendPush(r, p);
      if (code === 404 || code === 410) gone[r.endpoint] = true;
      else if (code >= 400) console.warn('push ' + code);
    });
  });
  props.setProperty('SENT', JSON.stringify(sent));
  saveMissed(missed);
  removeGone(gone);
}

/** Попередження, що прийшло б упродовж стількох хвилин після пуша про зміну, вливаємо в нього. */
var MERGE_WINDOW_MIN = 15;

/**
 * Щоб «графік змінено» і «відключення через N» не приходили парою: якщо в найближчі MERGE_WINDOW_MIN хв
 * пристрою має прийти попередження, воно стає заголовком пуша про зміну, а його ключі позначаються надісланими.
 */
function mergeSoonAlert(out, days, sub, k, sent) {
  if (!out.length || !sub.leads.length) return;
  var first = null;
  var keys = [];
  var local = Object.create(sent);
  for (var i = 0; i <= MERGE_WINDOW_MIN; i++) {
    var t = shiftKyiv(k, i);
    dueAlerts(days, [sub], t, local).forEach(function (a) {
      if (!a.point) return; // «світло має з'явитися» — окремо
      a.keys.forEach(function (key) { local[key] = true; keys.push(key); });
      if (!first) first = a;
    });
  }
  if (!first) return;
  var target = out.filter(function (p) { return p.tag === 'graph-' + first.point.date; })[0] || out[0];
  if (/^⚡/.test(target.title)) return; // термінова зміна вже сама про відключення
  var left = dayDiff(k.date, first.point.date) * 1440 + hmMin(first.point.hm) - k.min;
  var what = first.payload.title.replace(/^⚡\s*/, '').replace(/через .*$/, 'через ' + durationText(left));
  target.title = '⚡ Графік змінено — ' + what.charAt(0).toLowerCase() + what.slice(1);
  target.body = first.payload.body + '. ' + target.body;
  keys.forEach(function (key) { sent[key] = k.date; });
}

/** Київський момент через n хвилин. */
function shiftKyiv(k, n) {
  var min = k.min + n;
  return min < 1440 ? { date: k.date, min: min } : { date: addDays(k.date, 1), min: min - 1440 };
}

// ---------- відправка ----------

/** Шле payload усім підпискам, що проходять filter(row). */
function broadcast(filter, payload) {
  var gone = {};
  var count = 0;
  readTable('PushSubs').filter(filter).forEach(function (s) {
    var code = sendPush(s, payload);
    if (code === 404 || code === 410) gone[s.endpoint] = true;
    else if (code < 400) count++;
    else console.warn('push ' + code);
  });
  removeGone(gone);
  return count;
}

/** Підписки, видалені на пристрої (404/410), прибираємо. Викликати під замком. */
function removeGone(gone) {
  if (!Object.keys(gone).length) return;
  writeTable('PushSubs', readTable('PushSubs').filter(function (r) { return !gone[r.endpoint]; }));
}

/** Шле пуш на підписку. Повертає HTTP-код сервісу пушів. */
function sendPush(sub, payload) {
  var keys = vapidKeys();
  var subject = PropertiesService.getScriptProperties().getProperty('VAPID_SUBJECT') || 'https://github.com/';
  var body = WebPush.encrypt(JSON.stringify(payload), sub.p256dh, sub.auth, randomBytes);
  var res = UrlFetchApp.fetch(sub.endpoint, {
    method: 'post',
    contentType: 'application/octet-stream',
    headers: {
      Authorization: WebPush.vapidAuthorization(sub.endpoint, subject, keys, Date.now() / 1000),
      'Content-Encoding': 'aes128gcm',
      TTL: '3600',
      Urgency: 'high'
    },
    payload: Utilities.newBlob(toSignedBytes(body), 'application/octet-stream'),
    muteHttpExceptions: true
  });
  return res.getResponseCode();
}

/** Короткий опис «що зараз»: для тестового пуша. */
function statusLine(now) {
  var st = loadState();
  var k = kyivNow(now);
  var tl = buildTimeline(st.days || {}, k.date);
  if (!tl) return 'Графіка на сьогодні поки немає.';
  var nowSlot = dayDiff(tl.base, k.date) * SLOTS + Math.floor(k.min / SLOT_MIN);
  var blocks = findBlocks(tl.slots);
  var cur = blocks.filter(function (b) { return b.hardStart !== null && b.hardStart <= nowSlot && nowSlot < b.hardEnd; })[0];
  if (cur) return 'Зараз за графіком світла немає, до ' + pointText(slotPoint(tl.base, cur.hardEnd), k.date) + '.';
  var next = blocks.filter(function (b) { return b.hardStart !== null && b.hardStart > nowSlot; })[0];
  if (next) return 'Світло є. Наступне відключення о ' + pointText(slotPoint(tl.base, next.hardStart), k.date) + '.';
  return 'Світло є. Відключень більше не заплановано.';
}

function subPrefs(row) {
  return {
    name: row.name || '',
    leads: splitLeads(row.leads),
    changes: !!row.changes,
    tomorrow: !!row.tomorrow,
    grey: !!row.grey,
    restore: !!row.restore,
    sync: !!row.sync,
    quiet: quietText(row.quiet)
  };
}

/** Для клієнта: '00:00-07:00' або '' (вимкнено). */
function quietText(v) {
  var q = quietOf(v);
  return q ? hmOf(q.from) + '-' + hmOf(q.to) : '';
}

/** Від клієнта: '' → 'off', 'ГГ:ХХ-ГГ:ХХ' (ціла година чи пів) → як є. */
function parseQuiet(v) {
  v = str(v);
  if (!v) return 'off';
  var m = /^([01]\d|2[0-3]):(00|30)-([01]\d|2[0-3]):(00|30)$/.exec(v);
  if (!m || v.slice(0, 5) === v.slice(6)) throw new ApiError('Тихі години — у форматі ГГ:ХХ-ГГ:ХХ');
  return v;
}

/** Пристрої, яким уночі не надіслали щось важливе: { endpoint: true }. */
function loadMissed() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('QUIET_MISSED') || '{}'); } catch (e) { return {}; }
}

function saveMissed(m) {
  PropertiesService.getScriptProperties().setProperty('QUIET_MISSED', JSON.stringify(m));
}

function parseLeads(v) {
  var list = (Array.isArray(v) ? v : []).map(Number);
  if (list.some(function (n) { return LEAD_CHOICES.indexOf(n) === -1; })) {
    throw new ApiError('Попередження — лише ' + LEAD_CHOICES.join(', ') + ' хв');
  }
  return list.filter(function (n, i) { return list.indexOf(n) === i; }).sort(function (a, b) { return b - a; });
}

function splitLeads(s) {
  return String(s || '').split(',').map(Number).filter(function (n) { return n > 0; });
}

/** Короткий стабільний ідентифікатор підписки для ключів SENT. */
function subId(endpoint) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, endpoint);
  return Utilities.base64EncodeWebSafe(d).slice(0, 10);
}

/** VAPID-ключі у властивостях скрипта; створюються при першому зверненні. */
function vapidKeys() {
  var props = PropertiesService.getScriptProperties();
  var pub = props.getProperty('VAPID_PUBLIC_KEY');
  var priv = props.getProperty('VAPID_PRIVATE_KEY');
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  var k = WebPush.generateVapidKeys(randomBytes);
  props.setProperty('VAPID_PUBLIC_KEY', k.publicKey);
  props.setProperty('VAPID_PRIVATE_KEY', k.privateKey);
  return k;
}

/** Криптовипадкові байти: SHA-256 від випадкових UUID (Java SecureRandom). */
function randomBytes(n) {
  var out = new Uint8Array(n);
  var filled = 0;
  while (filled < n) {
    var seed = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random();
    var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed);
    for (var i = 0; i < d.length && filled < n; i++) out[filled++] = d[i] & 255;
  }
  return out;
}

function toSignedBytes(u8) {
  var out = new Array(u8.length);
  for (var i = 0; i < u8.length; i++) out[i] = u8[i] > 127 ? u8[i] - 256 : u8[i];
  return out;
}
