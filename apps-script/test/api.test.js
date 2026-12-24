const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadGas, graphResponse, slots } = require('./gas-mock');

const b64u = (buf) => Buffer.from(buf).toString('base64url');

/** «Пристрій»: ключі підписки як у браузера (P-256 + 16-байтовий auth). */
function device(endpoint = 'https://web.push.apple.com/QGuQyavXutnMH') {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, subscription: { endpoint, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } } };
}

/** Незалежне розшифрування RFC 8291 засобами Node (сторона браузера). */
function decrypt(body, dev) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const idlen = buf[20];
  const asPublic = buf.subarray(21, 21 + idlen);
  const ciphertext = buf.subarray(21 + idlen);
  const secret = dev.ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), dev.ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, dev.auth, info, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ciphertext.subarray(-16));
  const plain = Buffer.concat([d.update(ciphertext.subarray(0, -16)), d.final()]);
  return JSON.parse(plain.subarray(0, -1).toString('utf8'));
}

/** Світ із керованою відповіддю «сайту»: w.graph = {...}; w.fail = true. */
function world(opts = {}) {
  const state = { graph: graphResponse({ '2026-12-07': slots('11:00-14:30') }), fail: false, group: '1.2' };
  const w = loadGas({
    toe: (url) => {
      if (url.includes('/pw-accounts/building-names?')) return { code: 200, body: { buildingNames: [{ buildingName: '1', chergGpv: state.group }] } };
      if (state.fail) return { code: 503, body: 'down' };
      return { code: 200, body: state.graph };
    },
    ...opts
  });
  const token = w.ctx.setup();
  const api = (action, params = {}) => w.call({ token, action, ...params });
  const devices = {};
  const subscribe = (name, prefs = {}) => {
    const dev = device(`https://web.push.apple.com/${name}`);
    devices[dev.subscription.endpoint] = dev;
    const r = api('subscribePush', { subscription: dev.subscription, name, leads: [30], ...prefs });
    assert.equal(r.ok, true, r.error);
    return dev;
  };
  /** Розшифровані пуші з моменту останнього виклику: [{ to, title, body }]. */
  let seen = 0;
  const inbox = () => {
    const out = w.pushes.slice(seen).map((p) => ({ to: p.url.split('/').pop(), ...decrypt(p.opts.payload.bytes, devices[p.url]) }));
    seen = w.pushes.length;
    return out;
  };
  return { ...w, api, state, subscribe, inbox };
}

const at = (hm, date = '2026-12-07') => new Date(`${date}T${hm}:00+02:00`);

test('setup: токен, адреса за замовчуванням, два тригери — один раз', () => {
  const w = world();
  w.ctx.setup();
  assert.deepEqual(w.triggers.map((t) => `${t.h}/${t.m}`), ['fetchTick/5', 'alertTick/1']);
  assert.equal(w.props.GROUP, '1.2');
  assert.equal(w.props.CITY_ID, '20988');
  assert.equal(w.call({ token: 'bad', action: 'bootstrap' }).ok, false);
});

test('запит до API — як на сайті: черга, адреса, X-debug-key, повз кеш', () => {
  const w = world();
  w.ctx.fetchAndDiff(at('10:00'));
  const f = w.fetches.find((x) => x.url.includes('/a_gpv_g?'));
  const u = new URL(f.url);
  assert.equal(u.searchParams.get('group'), '1.2');
  assert.equal(u.searchParams.get('time'), '20988325651');
  assert.equal(u.searchParams.get('after'), '2026-12-07T00:00:00+00:00');
  assert.equal(u.searchParams.get('before'), '2026-12-08T12:00:00+00:00');
  assert.ok(u.searchParams.get('_'));
  assert.equal(Buffer.from(f.opts.headers['X-debug-key'], 'base64').toString(), '20988/32565/1');
});

test('перший запуск — тихо; поява графіка на завтра — пуш підпискам з tomorrow', () => {
  const w = world();
  w.subscribe('me');
  w.subscribe('mom', { tomorrow: false });
  w.ctx.fetchAndDiff(at('10:00'));
  assert.deepEqual(w.inbox(), []);

  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30'), '2026-12-08': slots('~05:30-06:00', '06:00-09:30', '15:30-19:00') });
  const ev = w.ctx.fetchAndDiff(at('20:30'));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].kind, 'tomorrow');
  const got = w.inbox();
  assert.equal(got.length, 1);
  assert.equal(got[0].to, 'me');
  assert.equal(got[0].title, '📅 Графік на завтра');
  assert.equal(got[0].body, '06:00–09:30, 15:30–19:00 (7 год без світла)');

  // те саме ще раз — нічого
  w.ctx.fetchAndDiff(at('20:35'));
  assert.deepEqual(w.inbox(), []);
  assert.equal(w.ctx.readTable('Changes').length, 1);
});

test('зміна протягом дня — пуш з «було/стало», лог у Changes; лише dateCreate — тиша', () => {
  const w = world();
  w.subscribe('me');
  w.subscribe('quiet', { changes: false });
  w.ctx.fetchAndDiff(at('10:00'));

  const g = graphResponse({ '2026-12-07': slots('11:00-14:30') });
  g['hydra:member'][0].dateCreate = '2026-12-07T12:00:00Z';
  w.state.graph = g;
  assert.equal(w.ctx.fetchAndDiff(at('10:05')).length, 0);

  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30', '18:00-20:00') });
  w.ctx.fetchAndDiff(at('10:10'));
  const got = w.inbox();
  assert.equal(got.length, 1);
  assert.equal(got[0].to, 'me');
  assert.equal(got[0].title, '🔄 Графік на сьогодні змінено');
  assert.equal(got[0].body, 'Було: 11:00–14:30. Стало: 11:00–14:30, 18:00–20:00');
  assert.equal(got[0].url, './?open=now');

  const log = w.ctx.readTable('Changes');
  assert.equal(log.length, 1);
  assert.equal(log[0].kind, 'changed');
  assert.equal(log[0].before, slots('11:00-14:30'));

  const boot = w.api('bootstrap').data;
  assert.equal(boot.days['2026-12-07'].slots, slots('11:00-14:30', '18:00-20:00'));
  assert.equal(boot.changes.length, 1);
  assert.equal(boot.address.label, 'Струсів, вул. Скала, 1');
});

test('нова доба: учорашній день лишається, позавчорашній прибирається', () => {
  const w = world();
  w.ctx.fetchAndDiff(at('10:00'));
  w.state.graph = graphResponse({ '2026-12-08': slots('06:00-09:00') });
  w.ctx.fetchAndDiff(at('00:05', '2026-12-08'));
  w.state.graph = graphResponse({ '2026-12-09': slots() });
  w.ctx.fetchAndDiff(at('00:05', '2026-12-09'));
  assert.deepEqual(Object.keys(w.api('bootstrap').data.days).sort(), ['2026-12-08', '2026-12-09']);
});

test('збій синхронізації: пуш після 3 невдач поспіль (лише з sync), потім «знову оновлюється»', () => {
  const w = world();
  w.subscribe('me', { changes: false, tomorrow: false });
  w.subscribe('quiet', { sync: false });
  w.ctx.fetchAndDiff(at('10:00'));
  w.state.fail = true;
  for (const hm of ['10:05', '10:10']) w.ctx.fetchAndDiff(at(hm));
  assert.deepEqual(w.inbox(), [], 'дві невдачі — ще тиша');
  w.ctx.fetchAndDiff(at('10:15'));
  const down = w.inbox();
  assert.equal(down.length, 1);
  assert.equal(down[0].to, 'me');
  assert.equal(down[0].title, '⚠️ Графік не оновлюється');
  assert.match(down[0].body, /HTTP 503/);
  for (let i = 0; i < 5; i++) w.ctx.fetchAndDiff(at('10:20'));
  assert.deepEqual(w.inbox(), [], 'не спамимо');
  const boot = w.api('bootstrap').data;
  assert.equal(boot.errorCount, 8);
  assert.equal(boot.lastError, 'HTTP 503');
  assert.equal(boot.days['2026-12-07'].slots, slots('11:00-14:30'), 'знімок не чіпаємо');
  w.state.fail = false;
  w.ctx.fetchAndDiff(at('10:50'));
  const up = w.inbox();
  assert.deepEqual(up.map((m) => `${m.to}: ${m.title}`), ['me: ✅ Графік знову оновлюється']);
  assert.match(up[0].body, /збій тривав/);
});

test('графіків не опубліковано (member: null, totalItems: 0) — не збій; незрозуміла відповідь — збій', () => {
  const w = world();
  w.subscribe('me');
  w.ctx.fetchAndDiff(at('10:00'));
  w.state.graph = { '@type': 'hydra:Collection', 'hydra:member': null, 'hydra:totalItems': 0 };
  for (const hm of ['10:00', '10:05', '10:10', '10:15']) w.ctx.fetchAndDiff(at(hm, '2026-12-08'));
  assert.deepEqual(w.inbox(), []);
  let boot = w.api('bootstrap').data;
  assert.equal(boot.errorCount, 0);
  assert.equal(boot.lastError, '');
  assert.deepEqual(Object.keys(boot.days), ['2026-12-07'], 'на сьогодні графіка немає');

  w.state.graph = graphResponse({ '2026-12-08': slots('18:00-20:00') });
  w.ctx.fetchAndDiff(at('11:00', '2026-12-08'));
  assert.deepEqual(w.inbox().map((m) => m.title), ['📅 Графік на сьогодні'], 'графік з\'явився знову');

  w.state.graph = { 'hydra:member': null };
  w.ctx.fetchAndDiff(at('11:05', '2026-12-08'));
  boot = w.api('bootstrap').data;
  assert.equal(boot.errorCount, 1);
  assert.equal(boot.lastError, 'неочікувана відповідь API');
});

test('коротка невдача (1–2 рази) — без пушів', () => {
  const w = world();
  w.subscribe('me');
  w.ctx.fetchAndDiff(at('10:00'));
  w.state.fail = true;
  w.ctx.fetchAndDiff(at('10:05'));
  w.state.fail = false;
  w.ctx.fetchAndDiff(at('10:10'));
  assert.deepEqual(w.inbox(), []);
});

test('SyncLog: рядок на кожну синхронізацію, з кодом, днями і подіями', () => {
  const w = world();
  w.ctx.fetchAndDiff(at('10:00'));
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30'), '2026-12-08': slots('06:00-09:00') });
  w.ctx.fetchAndDiff(at('20:00'));
  w.state.fail = true;
  w.ctx.fetchAndDiff(at('20:05'));
  const log = w.ctx.readTable('SyncLog');
  assert.equal(log.length, 3);
  assert.equal(log[0].ok, true);
  assert.equal(log[0].code, 200);
  assert.equal(log[0].group, '1.2');
  assert.equal(log[0].days, '2026-12-07 2026-12-07T10:00:00Z');
  assert.equal(log[1].events, 'tomorrow 2026-12-08');
  assert.equal(log[2].ok, false);
  assert.equal(log[2].code, 503);
  assert.equal(log[2].error, 'HTTP 503');
  assert.ok(w.active.getSheetByName('SyncLog').getMaxRows() >= 2600);
});

test('SyncLog: зберігаємо 7 днів', () => {
  const w = world();
  const rows = [];
  const start = Date.parse('2026-11-25T00:00:00Z');
  for (let i = 0; i < 288 * 8; i++) rows.push({ at: new Date(start + i * 300000).toISOString(), ok: true, code: 200, ms: 100, group: '1.2', days: '', events: '', error: '' });
  w.ctx.appendRows('SyncLog', rows);
  w.ctx.fetchAndDiff(at('10:00', '2026-12-03'));
  const log = w.ctx.readTable('SyncLog');
  assert.ok(log.length < 288 * 7 + 5, String(log.length));
  assert.ok(log[0].at >= '2026-11-26T08:00:00.000Z', log[0].at);
});

test('черга будинку змінилась — оновлюємо GROUP і повідомляємо', () => {
  const w = world();
  w.subscribe('me');
  w.ctx.fetchAndDiff(at('10:00'));
  w.state.group = '2.1';
  w.ctx.fetchAndDiff(at('10:05')); // того ж дня не перевіряємо
  assert.equal(w.props.GROUP, '1.2');
  w.state.graph = graphResponse({ '2026-12-08': slots() }, '2.1');
  w.ctx.fetchAndDiff(at('00:05', '2026-12-08'));
  assert.equal(w.props.GROUP, '2.1');
  assert.ok(w.inbox().some((m) => m.title === '⚙️ Змінилась черга'));
  assert.equal(new URL(w.fetches.filter((f) => f.url.includes('a_gpv_g')).pop().url).searchParams.get('group'), '2.1');
});

test('alertTick: «скоро відключення» за обраний час кожному пристрою окремо', () => {
  const w = world();
  w.subscribe('me', { leads: [60, 15] });
  w.subscribe('mom', { leads: [30], grey: true });
  w.state.graph = graphResponse({ '2026-12-07': slots('~15:00-15:30', '15:30-19:00') });
  w.ctx.fetchAndDiff(at('10:00'));

  const tick = (hm) => {
    w.ctx.sendDueAlerts(at(hm));
    return w.inbox().map((m) => `${m.to}: ${m.title}`);
  };
  assert.deepEqual(tick('14:29'), []);
  assert.deepEqual(tick('14:30'), ['me: ⚡ Відключення через 1 год', 'mom: ⚡ Можливе відключення через 30 хв']);
  assert.deepEqual(tick('14:31'), []);
  assert.deepEqual(tick('15:15'), ['me: ⚡ Відключення через 15 хв']);
  assert.deepEqual(tick('15:16'), []);
});

test('alertTick: ключі SENT короткі й старі прибираються', () => {
  const w = world();
  w.subscribe('me', { leads: [30] });
  w.state.graph = graphResponse({ '2026-12-07': slots('15:30-19:00') });
  w.ctx.fetchAndDiff(at('10:00'));
  w.ctx.sendDueAlerts(at('15:00'));
  const sent = JSON.parse(w.props.SENT);
  assert.equal(Object.keys(sent).length, 1);
  assert.ok(Object.keys(sent)[0].length < 50, Object.keys(sent)[0]);
  w.state.graph = graphResponse({ '2026-12-10': slots('15:30-19:00') });
  w.ctx.fetchAndDiff(at('10:00', '2026-12-10'));
  w.ctx.sendDueAlerts(at('15:00', '2026-12-10'));
  assert.deepEqual(Object.values(JSON.parse(w.props.SENT)), ['2026-12-10']);
});

test('видалена на пристрої підписка (410) прибирається', () => {
  const w = world({ pushStatus: () => 410 });
  w.subscribe('me');
  w.state.graph = graphResponse({ '2026-12-07': slots('15:30-19:00') });
  w.ctx.fetchAndDiff(at('10:00'));
  w.ctx.sendDueAlerts(at('15:00'));
  assert.equal(w.ctx.readTable('PushSubs').length, 0);
});

test('підписка: валідація, оновлення налаштувань, getPushPrefs, відписка', () => {
  const w = world();
  const dev = device();
  assert.equal(w.api('subscribePush', { subscription: { endpoint: 'http://x' } }).ok, false);
  assert.equal(w.api('subscribePush', { subscription: dev.subscription, leads: [7] }).ok, false);
  w.api('subscribePush', { subscription: dev.subscription, name: 'Я', leads: [15, 60, 15] });
  const r = w.api('subscribePush', { subscription: dev.subscription, name: 'Я', leads: [30], grey: true, restore: true, tomorrow: false });
  assert.deepEqual(r.data, { name: 'Я', leads: [30], changes: true, tomorrow: false, grey: true, restore: true, sync: true, quiet: '00:00-07:00' });
  assert.equal(w.ctx.readTable('PushSubs').length, 1);
  assert.deepEqual(w.api('getPushPrefs', { endpoint: dev.subscription.endpoint }).data.leads, [30]);
  w.api('unsubscribePush', { endpoint: dev.subscription.endpoint });
  assert.equal(w.api('getPushPrefs', { endpoint: dev.subscription.endpoint }).data, null);
  assert.equal(w.api('testPush', { endpoint: dev.subscription.endpoint }).ok, false);
});

test('тестовий пуш: шифрування сумісне зі стандартом, текст про поточний стан', () => {
  const w = world();
  const dev = w.subscribe('me');
  w.ctx.fetchAndDiff(new Date());
  const r = w.api('testPush', { endpoint: dev.subscription.endpoint });
  assert.equal(r.ok, true, r.error);
  const [m] = w.inbox();
  assert.equal(m.title, 'Тест LightWatch 💡');
  assert.ok(m.body.length > 5);
});

test('refresh: не частіше разу на хвилину', () => {
  const w = world();
  const count = () => w.fetches.filter((f) => f.url.includes('a_gpv_g')).length;
  w.api('refresh');
  w.api('refresh');
  assert.equal(count(), 1);
});

test('без Fetch.gs — зрозуміла помилка замість «fetchTick is not defined»', () => {
  const g = loadGas({ props: { API_TOKEN: 't' }, skip: ['Fetch.gs'] });
  const r = g.call({ token: 't', action: 'refresh' });
  assert.equal(r.ok, false);
  assert.match(r.error, /бракує файлів: Fetch\.gs/);
});

test('зміна графіка: відключення вже почалось — «світла вже немає», без звичайного «змінено»', () => {
  const w = world();
  w.subscribe('me', { leads: [30] });
  w.subscribe('quiet', { leads: [], changes: false }); // нічого не хоче
  w.ctx.fetchAndDiff(at('11:00'));
  w.inbox();
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30', '16:00-18:00') });
  w.ctx.fetchAndDiff(at('16:20'));
  const msgs = w.inbox();
  assert.deepEqual(msgs.map((m) => `${m.to}: ${m.title}`), ['me: ⚡ Графік змінено — світла вже немає']);
  assert.equal(msgs[0].body, 'За новим графіком без світла до 18:00. Було: без відключень. Стало: зараз–18:00');
  // попередження «скоро» вже не прийде (початок у минулому)
  w.ctx.sendDueAlerts(at('16:21'));
  assert.equal(w.inbox().length, 0);
});

test('зміна графіка: відключення раніше за запас — одразу «через N хв», alertTick не дублює', () => {
  const w = world();
  w.subscribe('me', { leads: [60, 15] });
  w.subscribe('alerts-only', { leads: [30], changes: false });
  w.subscribe('changes-only', { leads: [] });
  w.ctx.fetchAndDiff(at('15:00'));
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30', '16:00-18:00') });
  w.ctx.fetchAndDiff(at('15:40'));
  assert.deepEqual(w.inbox().map((m) => `${m.to}: ${m.title}`).sort(), [
    'alerts-only: ⚡ Графік змінено — відключення через 20 хв',
    'changes-only: 🔄 Графік на сьогодні змінено',
    'me: ⚡ Графік змінено — відключення через 20 хв'
  ]);
  for (const hm of ['15:41', '15:45', '15:50']) w.ctx.sendDueAlerts(at(hm));
  assert.equal(w.inbox().length, 0);
});

test('зміна графіка: відключення далеко або вже відоме — звичайний пуш, попередження вчасно', () => {
  const w = world();
  w.subscribe('me', { leads: [30] });
  w.ctx.fetchAndDiff(at('09:00'));
  // відключення 11:00 вже було відоме (попередження о 10:30 прийшло); змінилось лише закінчення
  w.ctx.sendDueAlerts(at('10:30'));
  assert.deepEqual(w.inbox().map((m) => m.title), ['⚡ Відключення через 30 хв']);
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-15:30') });
  w.ctx.fetchAndDiff(at('10:45'));
  assert.deepEqual(w.inbox().map((m) => m.title), ['🔄 Графік на сьогодні змінено']);
  // нове — далеко (через 3 год)
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-15:30', '18:00-20:00') });
  w.ctx.fetchAndDiff(at('15:00'));
  assert.deepEqual(w.inbox().map((m) => m.title), ['🔄 Графік на сьогодні змінено']);
  w.ctx.sendDueAlerts(at('17:30'));
  assert.deepEqual(w.inbox().map((m) => m.title), ['⚡ Відключення через 30 хв']);
});

test('зміна графіка лише в минулому — без пуша, але в історії', () => {
  const w = world();
  w.subscribe('me');
  w.ctx.fetchAndDiff(at('09:00'));
  w.inbox();
  w.state.graph = graphResponse({ '2026-12-07': slots('10:00-14:30') });
  w.ctx.fetchAndDiff(at('15:00'));
  assert.deepEqual(w.inbox(), []);
  const log = w.ctx.readTable('Changes');
  assert.equal(log.at(-1).summary.startsWith('Було:'), true);
});

test('термінова зміна: у тексті немає минулого, лише далі', () => {
  const w = world();
  w.subscribe('me', { leads: [30] });
  w.ctx.fetchAndDiff(at('11:00'));
  w.inbox();
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30', '16:00-18:00', '21:00-22:00') });
  w.ctx.fetchAndDiff(at('16:20'));
  const [m] = w.inbox();
  assert.equal(m.body, 'За новим графіком без світла до 18:00. Було: без відключень. Стало: зараз–18:00, 21:00–22:00');
});

test('тихі години: за замовчуванням 00:00–07:00, налаштовуються і вимикаються', () => {
  const w = world();
  const dev = w.subscribe('me');
  const prefs = (extra = {}) => w.api('subscribePush', { subscription: dev.subscription, name: 'me', leads: [30], ...extra });
  assert.equal(w.api('getPushPrefs', { endpoint: dev.subscription.endpoint }).data.quiet, '00:00-07:00');
  assert.equal(prefs({ quiet: '23:00-08:30' }).data.quiet, '23:00-08:30');
  assert.equal(prefs().data.quiet, '23:00-08:30'); // старий клієнт без поля — не скидає
  assert.equal(prefs({ quiet: '' }).data.quiet, '');
  assert.equal(prefs({ quiet: '07:00-07:00' }).ok, false);
  assert.equal(prefs({ quiet: '7-8' }).ok, false);
});

test('тихі години: нічне попередження не приходить; про ранкове — підсумок о 07:00', () => {
  const w = world();
  w.subscribe('me', { leads: [30] });
  w.subscribe('owl', { leads: [30], quiet: '' });
  w.state.graph = graphResponse({ '2026-12-07': slots('03:00-05:00', '07:00-09:00', '18:00-20:00') });
  w.ctx.fetchAndDiff(at('00:05'));
  w.inbox();
  for (const hm of ['02:30', '02:31', '06:30', '06:31']) w.ctx.sendDueAlerts(at(hm));
  assert.deepEqual(w.inbox().map((m) => `${m.to}: ${m.title}`), ['owl: ⚡ Відключення через 30 хв', 'owl: ⚡ Відключення через 30 хв']);
  w.ctx.sendDueAlerts(at('07:00'));
  assert.deepEqual(w.inbox().map((m) => `${m.to}: ${m.title} — ${m.body}`), ['me: 🌅 Графік на сьогодні — Відключення далі: зараз–09:00, 18:00–20:00']);
  w.ctx.sendDueAlerts(at('07:01'));
  assert.deepEqual(w.inbox(), []);
});

test('тихі години: вночі змінився графік — пуш зранку, а не вночі', () => {
  const w = world();
  w.subscribe('me', { leads: [] });
  w.ctx.fetchAndDiff(at('00:05'));
  w.inbox();
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30', '16:00-18:00') });
  w.ctx.fetchAndDiff(at('03:00'));
  w.ctx.sendDueAlerts(at('06:59'));
  assert.deepEqual(w.inbox(), []);
  w.ctx.sendDueAlerts(at('07:00'));
  assert.deepEqual(w.inbox().map((m) => m.body), ['Відключення далі: 11:00–14:30, 16:00–18:00']);
});

test('тихі години: нічне відключення без ранкового — підсумку немає', () => {
  const w = world();
  w.subscribe('me', { leads: [30] });
  w.state.graph = graphResponse({ '2026-12-07': slots('03:00-05:00') });
  w.ctx.fetchAndDiff(at('00:05'));
  w.inbox();
  for (const hm of ['02:30', '07:00', '07:01']) w.ctx.sendDueAlerts(at(hm));
  assert.deepEqual(w.inbox(), []);
});

test('зміна графіка + попередження впритик — один пуш, а не пара', () => {
  const w = world();
  w.subscribe('me', { leads: [60, 15] });
  w.subscribe('grey', { leads: [30], grey: true });
  w.ctx.fetchAndDiff(at('12:00'));
  w.inbox();
  // о 15:00 з'являється відключення 16:00 (перемикання з 15:30)
  w.state.graph = graphResponse({ '2026-12-07': slots('11:00-14:30', '~15:30-16:00', '16:00-18:00') });
  w.ctx.fetchAndDiff(at('15:00'));
  const msgs = w.inbox().sort((a, b) => a.to.localeCompare(b.to));
  assert.deepEqual(msgs.map((m) => `${m.to}: ${m.title}`), [
    'grey: ⚡ Графік змінено — можливе відключення через 30 хв',
    'me: ⚡ Графік змінено — відключення через 1 год'
  ]);
  assert.equal(msgs[1].body, 'За графіком без світла 16:00–18:00. Було: без відключень. Стало: 16:00–18:00');
  // наступні хвилини — тиша; попередження за 15 хв приходить у свій час
  for (const hm of ['15:01', '15:05', '15:10']) w.ctx.sendDueAlerts(at(hm));
  assert.deepEqual(w.inbox(), []);
  w.ctx.sendDueAlerts(at('15:45'));
  assert.deepEqual(w.inbox().map((m) => `${m.to}: ${m.title}`), ['me: ⚡ Відключення через 15 хв']);
});
