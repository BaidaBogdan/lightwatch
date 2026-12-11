const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, slots } = require('./gas-mock');
const fixture = require('./fixtures/a_gpv_g.json');

const { ctx } = loadGas();

test('parseGraphs: реальна відповідь API → два дні по 48 слотів', () => {
  const g = ctx.parseGraphs(fixture, '1.2');
  assert.deepEqual(Object.keys(g).sort(), ['2026-12-07', '2026-12-08']);
  assert.equal(g['2026-12-07'].slots, slots('~10:30-11:00', '11:00-14:30', '~14:30-15:00'));
  assert.equal(g['2026-12-08'].slots, slots('~05:30-06:00', '06:00-09:30', '~09:30-10:00', '~15:00-15:30', '15:30-19:00', '~19:00-19:30'));
  assert.equal(ctx.daySummary(g['2026-12-08'].slots), '06:00–09:30, 15:30–19:00');
  assert.equal(ctx.offHours(g['2026-12-08'].slots), 7);
});

test('parseGraphs: немає черги в dataJsopfrn → без відключень; дві версії дня → новіша', () => {
  const json = {
    'hydra:member': [
      { dateCreate: '2026-12-07T08:00:00Z', dateGraph: '2026-12-07T00:00:00Z', dataJson: { '1.2': { times: { '10:00': '1' } } } },
      { dateCreate: '2026-12-07T09:00:00Z', dateGraph: '2026-12-07T00:00:00Z', dataJson: { '1.2': { times: { '11:00': '1' } } } },
      { dateCreate: '2026-12-08T09:00:00Z', dateGraph: '2026-12-08T00:00:00Z', dataJson: { '2.1': {} } }
    ]
  };
  const g = ctx.parseGraphs(json, '1.2');
  assert.equal(g['2026-12-07'].slots, slots('11:00-11:30'));
  assert.equal(g['2026-12-08'].slots, '0'.repeat(48));
});

test('parseGraphs: ключ черги з суфіксом (1.2#Пд) — як у реальному API з 11.12.2026', () => {
  const json = {
    'hydra:member': [
      { dateCreate: '2026-12-11T14:58:11Z', dateGraph: '2026-12-11T00:00:00Z', dataJson: { '1.2#Пд': { times: { '06:00': '1', '06:30': '10' } } } },
      { dateCreate: '2026-12-11T15:00:00Z', dateGraph: '2026-12-12T00:00:00Z', dataJson: { '1.21#Пд': { times: { '06:00': '1' } } } }
    ]
  };
  const g = ctx.parseGraphs(json, '1.2');
  assert.equal(g['2026-12-11'].slots, slots('06:00-06:30', '~06:30-07:00'));
  assert.equal(g['2026-12-12'].slots, '0'.repeat(48));
});

test('findBlocks / daySummary: межі доби, лише перемикання', () => {
  assert.equal(ctx.daySummary('0'.repeat(48)), 'без відключень');
  assert.equal(ctx.daySummary(slots('22:00-24:00')), '22:00–24:00');
  assert.equal(ctx.daySummary(slots('00:00-02:00', '~02:00-02:30')), '00:00–02:00');
  assert.equal(ctx.daySummary(slots('~12:00-12:30')), '~12:00–12:30');
  const b = ctx.findBlocks(slots('~05:30-06:00', '06:00-09:30', '~09:30-10:00'));
  assert.equal(b.length, 1);
  assert.deepEqual({ ...b[0] }, { start: 11, end: 20, hardStart: 12, hardEnd: 19 });
});

test('changeSummary', () => {
  assert.equal(
    ctx.changeSummary(slots('11:00-14:30'), slots('06:00-09:30', '15:30-19:00')),
    'Було: 11:00–14:30. Стало: 06:00–09:30, 15:30–19:00'
  );
  assert.equal(
    ctx.changeSummary(slots('11:00-14:30'), slots('~10:30-11:00', '11:00-14:30')),
    'Змінились вікна перемикання. Графік: 11:00–14:30'
  );
});

test('buildTimeline склеює дні поспіль, починаючи з учора', () => {
  const days = { '2026-12-06': { slots: slots('22:00-24:00') }, '2026-12-07': { slots: slots('00:00-01:00') }, '2026-12-09': { slots: slots() } };
  const tl = ctx.buildTimeline(days, '2026-12-07');
  assert.equal(tl.base, '2026-12-06');
  assert.equal(tl.slots.length, 96);
  assert.equal(ctx.buildTimeline(days, '2026-12-08'), null);
  const blocks = ctx.findBlocks(tl.slots);
  assert.equal(blocks.length, 1); // через північ — один блок
});

test('durationText', () => {
  assert.equal(ctx.durationText(5), '5 хв');
  assert.equal(ctx.durationText(60), '1 год');
  assert.equal(ctx.durationText(90), '1 год 30 хв');
});

// ---------- dueAlerts ----------

const day = (s) => ({ '2026-12-07': { slots: s } });
const at = (hm, date = '2026-12-07') => ({ date, min: Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)) });
const sub = (o = {}) => ({ id: 'A', endpoint: 'https://push/a', leads: [60, 15], grey: false, restore: false, ...o });

function run(days, subs, now, sent = {}) {
  const out = ctx.dueAlerts(days, subs, now, sent);
  out.forEach((a) => a.keys.forEach((k) => (sent[k] = true)));
  return out.map((a) => ({ ...a, keys: [...a.keys], payload: { ...a.payload } }));
}

test('dueAlerts: попередження за 60 і за 15 хв, кожне один раз', () => {
  const days = day(slots('~15:00-15:30', '15:30-19:00'));
  const sent = {};
  assert.equal(run(days, [sub()], at('14:29'), sent).length, 0);
  const a = run(days, [sub()], at('14:30'), sent);
  assert.equal(a.length, 1);
  assert.equal(a[0].payload.title, '⚡ Відключення через 1 год');
  assert.equal(a[0].payload.body, 'За графіком без світла 15:30–19:00');
  assert.equal(run(days, [sub()], at('14:31'), sent).length, 0);
  const b = run(days, [sub()], at('15:16'), sent);
  assert.equal(b.length, 1);
  assert.equal(b[0].payload.title, '⚡ Відключення через 14 хв');
  assert.equal(run(days, [sub()], at('15:20'), sent).length, 0);
  assert.equal(run(days, [sub()], at('15:30'), sent).length, 0); // уже почалось
});

test('dueAlerts: графік з\'явився пізно — одне повідомлення замість двох', () => {
  const days = day(slots('15:30-19:00'));
  const sent = {};
  const a = run(days, [sub()], at('15:20'), sent);
  assert.equal(a.length, 1);
  assert.equal(a[0].keys.length, 2);
  assert.equal(a[0].payload.title, '⚡ Відключення через 10 хв');
});

test('dueAlerts: перемикання — лише з grey, від початку сірого слоту', () => {
  const days = day(slots('~15:00-15:30', '15:30-19:00'));
  const a = run(days, [sub({ grey: true, leads: [30] })], at('14:30'));
  assert.equal(a.length, 1);
  assert.equal(a[0].payload.title, '⚡ Можливе відключення через 30 хв');
  assert.equal(a[0].payload.body, 'Перемикання з 15:00, за графіком без світла 15:30–19:00');
  // без grey — від 15:30
  assert.equal(run(days, [sub({ leads: [30] })], at('14:30')).length, 0);
  assert.equal(run(days, [sub({ leads: [30] })], at('15:00')).length, 1);
  // лише сірий блок без grey — тиша
  assert.equal(run(day(slots('~12:00-12:30')), [sub({ leads: [30] })], at('11:45')).length, 0);
  const g = run(day(slots('~12:00-12:30')), [sub({ grey: true, leads: [30] })], at('11:45'));
  assert.equal(g[0].payload.title, 'Можливе відключення через 15 хв');
});

test('dueAlerts: відключення завтра після півночі', () => {
  const days = { '2026-12-07': { slots: slots() }, '2026-12-08': { slots: slots('00:00-03:00') } };
  const a = run(days, [sub({ leads: [30] })], at('23:40'));
  assert.equal(a.length, 1);
  assert.equal(a[0].payload.title, '⚡ Відключення через 20 хв');
  assert.equal(a[0].payload.body, 'За графіком без світла 00:00 завтра–03:00 завтра');
});

test('dueAlerts: відключення через північ — без попередження опівночі', () => {
  const days = { '2026-12-07': { slots: slots('22:00-24:00') }, '2026-12-08': { slots: slots('00:00-02:00') } };
  const sent = {};
  assert.equal(run(days, [sub({ leads: [30] })], at('21:30'), sent).length, 1);
  assert.equal(run(days, [sub({ leads: [30] })], at('23:30'), sent).length, 0);
  assert.equal(run(days, [sub({ leads: [30] })], at('00:00', '2026-12-08'), sent).length, 0);
});

test('dueAlerts: графік змінився — нове попередження для нового часу', () => {
  const sent = {};
  assert.equal(run(day(slots('15:30-19:00')), [sub({ leads: [60] })], at('14:30'), sent).length, 1);
  assert.equal(run(day(slots('16:00-19:00')), [sub({ leads: [60] })], at('15:00'), sent).length, 1);
});

test('dueAlerts: «світло має з\'явитися» лише з restore, і не на межі невідомого дня', () => {
  const days = day(slots('15:30-19:00', '~19:00-19:30'));
  const sent = {};
  assert.equal(run(days, [sub({ leads: [] })], at('19:00'), sent).length, 0);
  const r = run(days, [sub({ leads: [], restore: true })], at('19:02'), sent);
  assert.equal(r.length, 1);
  assert.equal(r[0].payload.body, 'За графіком відключення закінчилось о 19:00 (перемикання до 19:30)');
  assert.equal(run(days, [sub({ leads: [], restore: true })], at('19:05'), sent).length, 0);
  assert.equal(run(day(slots('22:00-24:00')), [sub({ leads: [], restore: true })], at('23:59')).length, 0);
});

test('dueAlerts: на сьогодні графіка немає → нічого', () => {
  assert.equal(run({ '2026-12-08': { slots: slots('10:00-12:00') } }, [sub()], at('09:30')).length, 0);
});

test('aheadSummary: було/стало лише від теперішнього моменту', () => {
  const before = slots('06:00-09:30', '15:30-19:00');
  // змінилось лише минуле — пушу немає
  assert.equal(ctx.aheadSummary(before, slots('07:00-09:30', '15:30-19:00'), 12 * 60), null);
  // зараз 16:10 — посеред відключення; ранкове 06:00–09:30 не згадуємо
  assert.equal(
    ctx.aheadSummary(before, slots('06:00-09:30', '15:30-18:00', '21:00-23:00'), 16 * 60 + 10),
    'Було: зараз–19:00. Стало: зараз–18:00, 21:00–23:00'
  );
  assert.equal(
    ctx.aheadSummary(before, slots('06:00-09:30', '14:00-16:00'), 12 * 60),
    'Було: 15:30–19:00. Стало: 14:00–16:00'
  );
  assert.equal(ctx.aheadSummary(before, slots('06:00-09:30'), 12 * 60), 'Було: 15:30–19:00. Стало: без відключень');
  assert.equal(
    ctx.aheadSummary(before, slots('06:00-09:30', '~15:00-15:30', '15:30-19:00'), 12 * 60),
    'Змінились вікна перемикання. Графік: 15:30–19:00'
  );
  // інший день — весь день
  assert.equal(ctx.aheadSummary(before, slots('10:00-12:00'), null), 'Було: 06:00–09:30, 15:30–19:00. Стало: 10:00–12:00');
});
