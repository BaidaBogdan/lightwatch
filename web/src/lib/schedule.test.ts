import { describe, expect, it } from 'vitest';
import { currentStatus, daySummary, durationText, findBlocks, hoursText, kyivNow, offHours, periods, type KyivNow , upcomingOutages } from './schedule';

/** slots('06:00-09:30', '~05:30-06:00') — '~' = перемикання. */
function slots(...ranges: string[]) {
  const a = Array(48).fill('0');
  const idx = (hm: string) => (hm === '24:00' ? 48 : Number(hm.slice(0, 2)) * 2 + (hm.slice(3) === '30' ? 1 : 0));
  for (let r of ranges) {
    const grey = r.startsWith('~');
    if (grey) r = r.slice(1);
    const [from, to] = r.split('-');
    for (let i = idx(from); i < idx(to); i++) a[i] = grey ? '2' : '1';
  }
  return a.join('');
}
const at = (hm: string, date = '2026-12-07'): KyivNow => ({ date, min: Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)), sec: 0 });
const T = '2026-12-07';
const N = '2026-12-08';

describe('schedule', () => {
  it('summary і години — як на бекенді', () => {
    const s = slots('~05:30-06:00', '06:00-09:30', '~09:30-10:00', '15:30-19:00');
    expect(daySummary(s)).toBe('06:00–09:30, 15:30–19:00');
    expect(offHours(s)).toBe(7);
    expect(hoursText(3.5)).toBe('3,5 год');
    expect(hoursText(0.5)).toBe('30 хв');
    expect(findBlocks(s)).toHaveLength(2);
    expect(durationText(0)).toBe('менше хвилини');
    expect(durationText(135)).toBe('2 год 15 хв');
  });

  it('kyivNow враховує часовий пояс', () => {
    expect(kyivNow(new Date('2026-12-07T22:30:15Z'))).toEqual({ date: N, min: 30, sec: 15 });
  });

  it('світло є, наступне відключення', () => {
    const days = { [T]: { slots: slots('~15:00-15:30', '15:30-19:00') } };
    expect(currentStatus(days, at('14:00'))).toEqual({
      kind: 'on',
      next: { at: '15:30', inMin: 90, maybeAt: '15:00' },
      tail: false
    });
    expect(currentStatus(days, at('20:00'))).toEqual({ kind: 'on', next: null, tail: false });
  });

  it('світла немає — до кінця з урахуванням перемикання', () => {
    const days = { [T]: { slots: slots('15:30-19:00', '~19:00-19:30') } };
    expect(currentStatus(days, at('16:00'))).toEqual({ kind: 'off', until: '19:00', inMin: 180, maybeUntil: '19:30', open: false });
    expect(currentStatus(days, at('19:10'))).toMatchObject({ kind: 'switch-after', until: '19:30' });
  });

  it('перемикання перед відключенням', () => {
    const days = { [T]: { slots: slots('~15:00-15:30', '15:30-19:00') } };
    expect(currentStatus(days, at('15:10'))).toMatchObject({ kind: 'switch-before', offAt: '15:30', inMin: 20 });
  });

  it('через північ: кінець завтра; без графіка на завтра — кінець невідомий', () => {
    const days = { [T]: { slots: slots('22:00-24:00') }, [N]: { slots: slots('00:00-02:00') } };
    expect(currentStatus(days, at('23:00'))).toEqual({ kind: 'off', until: '02:00 завтра', inMin: 180, maybeUntil: null, open: false });
    expect(currentStatus({ [T]: days[T] }, at('23:00'))).toMatchObject({ kind: 'off', until: '00:00 завтра', open: true });
    expect(currentStatus(days, at('21:00'))).toMatchObject({ kind: 'on', tail: true });
  });

  it('немає графіка на сьогодні', () => {
    expect(currentStatus({ [N]: { slots: slots() } }, at('10:00'))).toEqual({ kind: 'unknown' });
  });
});

describe('periods', () => {
  it('ділить день на однорідні відрізки', () => {
    const p = periods(slots('~05:30-06:00', '06:00-09:30'));
    expect(p).toEqual([
      { kind: '0', start: 0, end: 11 },
      { kind: '2', start: 11, end: 12 },
      { kind: '1', start: 12, end: 19 },
      { kind: '0', start: 19, end: 48 }
    ]);
    expect(periods('0'.repeat(48))).toEqual([{ kind: '0', start: 0, end: 48 }]);
  });
});

describe('upcomingOutages', () => {
  const day = (...r: [number, number][]) => {
    const a = Array(48).fill('0');
    for (const [s, e] of r) for (let i = s; i < e; i++) a[i] = '1';
    return a.join('');
  };
  it('увечері бачить відключення завтра, поточне — першим', () => {
    const days = { '2026-12-07': { slots: day([22, 29], [46, 48]) }, '2026-12-08': { slots: day([0, 2], [12, 19]) } };
    const now = { date: '2026-12-07', min: 23 * 60 + 39, sec: 0 };
    const [a, b] = upcomingOutages(days, now);
    expect(a).toMatchObject({ from: '23:00', to: '01:00 завтра', current: true });
    expect(b).toMatchObject({ from: '06:00 завтра', to: '09:30 завтра', current: false, inMin: 381 });
  });
});
