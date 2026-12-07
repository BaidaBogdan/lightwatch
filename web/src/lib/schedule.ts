// Логіка графіка на клієнті — та сама модель, що й у apps-script/Schedule.gs.
// День = 48 символів (по півгодини): '0' світло є, '1' відключення, '2' час на перемикання.

export const SLOTS = 48;
export const SLOT_MIN = 30;

export interface Block {
  start: number;
  end: number;
  /** межі '1' (null — лише перемикання) */
  hardStart: number | null;
  hardEnd: number | null;
}

export interface KyivNow {
  date: string;
  /** хвилини від півночі */
  min: number;
  /** секунди в поточній хвилині — для плавного маркера */
  sec: number;
}

export function kyivNow(d = new Date()): KyivNow {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute), sec: Number(p.second) };
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
}

export const pad2 = (n: number) => String(n).padStart(2, '0');
export const hmOf = (min: number) => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;

export function findBlocks(slots: string): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < slots.length) {
    if (slots[i] === '0') {
      i++;
      continue;
    }
    const b: Block = { start: i, end: i, hardStart: null, hardEnd: null };
    while (i < slots.length && slots[i] !== '0') {
      if (slots[i] === '1') {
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

export function blockText(b: Block): string {
  if (b.hardStart === null) return `~${hmOf(b.start * SLOT_MIN)}–${hmOf(b.end * SLOT_MIN)}`;
  return `${hmOf(b.hardStart * SLOT_MIN)}–${hmOf(b.hardEnd! * SLOT_MIN)}`;
}

export function daySummary(slots: string): string {
  const blocks = findBlocks(slots);
  return blocks.length ? blocks.map(blockText).join(', ') : 'без відключень';
}

/** Години без світла (лише '1'). */
export function offHours(slots: string): number {
  let n = 0;
  for (const c of slots) if (c === '1') n++;
  return n / 2;
}

export function hoursText(h: number): string {
  if (!h) return '0 год';
  const whole = Math.floor(h);
  if (!whole) return '30 хв';
  return `${whole}${h - whole >= 0.5 ? ',5' : ''} год`;
}

/** '1 год 30 хв', '45 хв', 'менше хвилини'. */
export function durationText(min: number): string {
  min = Math.max(0, Math.round(min));
  if (!min) return 'менше хвилини';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} хв`;
  return `${h} год${m ? ` ${m} хв` : ''}`;
}

export interface DayRec {
  slots: string;
  dateCreate?: string;
  since?: string;
}

export interface Timeline {
  base: string;
  slots: string;
}

/** Неперервна шкала з днів поспіль, що містить сьогодні. */
export function buildTimeline(days: Record<string, DayRec>, today: string): Timeline | null {
  if (!days[today]) return null;
  let base = today;
  while (days[addDays(base, -1)]) base = addDays(base, -1);
  let slots = '';
  for (let d = base; days[d]; d = addDays(d, 1)) slots += days[d].slots;
  return { base, slots };
}

/** Абсолютна хвилина шкали → 'ГГ:ХХ' (+ ' завтра'). */
export function pointText(tl: Timeline, slotIdx: number, today: string): string {
  const dayN = Math.floor(slotIdx / SLOTS);
  const date = addDays(tl.base, dayN);
  const hm = hmOf((slotIdx - dayN * SLOTS) * SLOT_MIN);
  const d = dayDiff(today, date);
  return hm + (d === 1 ? ' завтра' : d === -1 ? ' вчора' : '');
}

export type Status =
  | { kind: 'unknown' }
  | { kind: 'on'; next: { at: string; inMin: number; maybeAt: string | null } | null; tail: boolean }
  | { kind: 'off'; until: string; inMin: number; maybeUntil: string | null; open: boolean }
  | { kind: 'switch-before'; offAt: string | null; inMin: number; until: string }
  | { kind: 'switch-after'; until: string; inMin: number; open: boolean };

/**
 * Що зараз і що далі.
 * tail — для 'on': чи відома шкала далі за сьогодні (є графік на завтра).
 * open — блок упирається в кінець відомої шкали (кінець насправді невідомий).
 */
export function currentStatus(days: Record<string, DayRec>, now: KyivNow): Status {
  const tl = buildTimeline(days, now.date);
  if (!tl) return { kind: 'unknown' };
  const nowAbs = dayDiff(tl.base, now.date) * 1440 + now.min + now.sec / 60;
  const nowSlot = Math.floor(nowAbs / SLOT_MIN);
  const total = tl.slots.length;
  const blocks = findBlocks(tl.slots);
  const mins = (slot: number) => slot * SLOT_MIN - nowAbs;
  const at = (slot: number) => pointText(tl, slot, now.date);
  const cur = blocks.find((b) => b.start <= nowSlot && nowSlot < b.end);

  if (cur) {
    const open = cur.end >= total;
    if (cur.hardStart !== null && cur.hardStart <= nowSlot && nowSlot < cur.hardEnd!) {
      return {
        kind: 'off',
        until: at(cur.hardEnd!),
        inMin: mins(cur.hardEnd!),
        maybeUntil: cur.end > cur.hardEnd! ? at(cur.end) : null,
        open: open && cur.hardEnd === cur.end
      };
    }
    if (cur.hardStart !== null && nowSlot < cur.hardStart) {
      return { kind: 'switch-before', offAt: at(cur.hardStart), inMin: mins(cur.hardStart), until: at(cur.hardEnd!) };
    }
    if (cur.hardStart === null) return { kind: 'switch-before', offAt: null, inMin: mins(cur.end), until: at(cur.end) };
    return { kind: 'switch-after', until: at(cur.end), inMin: mins(cur.end), open };
  }

  const next = blocks.find((b) => b.start > nowSlot && b.hardStart !== null);
  const tail = total - dayDiff(tl.base, now.date) * SLOTS > SLOTS;
  if (!next) return { kind: 'on', next: null, tail };
  return {
    kind: 'on',
    next: { at: at(next.hardStart!), inMin: mins(next.hardStart!), maybeAt: next.start < next.hardStart! ? at(next.start) : null },
    tail
  };
}

/** 'сьогодні', 'завтра', 'вчора' або '8 грудня'. */
export function dayLabel(date: string, today: string): string {
  const d = dayDiff(today, date);
  if (d === 0) return 'сьогодні';
  if (d === 1) return 'завтра';
  if (d === -1) return 'вчора';
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

export function weekdayLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}

export interface Period {
  /** '0' світло є, '1' відключення, '2' перемикання */
  kind: '0' | '1' | '2';
  /** слоти дня, end виключно */
  start: number;
  end: number;
}

/** День як послідовність однорідних відрізків (для розкладу списком і дуг циферблата). */
export function periods(slots: string): Period[] {
  const out: Period[] = [];
  for (let i = 0; i < slots.length; i++) {
    const kind = slots[i] as Period['kind'];
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.end = i + 1;
    else out.push({ kind, start: i, end: i + 1 });
  }
  return out;
}

export interface Outage {
  /** 'ГГ:ХХ' (+ ' завтра') — початок/кінець гарантованого відключення */
  from: string;
  to: string;
  /** можливий початок раніше (сірі слоти перед), якщо є */
  maybeFrom: string | null;
  /** хвилин до початку (≤ 0 — вже триває) */
  inMin: number;
  /** хвилин до кінця */
  leftMin: number;
  durMin: number;
  current: boolean;
  /** кінець упирається в межу відомого графіка */
  open: boolean;
}

/** Найближчі відключення (поточне — першим) у межах відомої шкали (сьогодні + завтра). */
export function upcomingOutages(days: Record<string, DayRec>, now: KyivNow, limit = 3): Outage[] {
  const tl = buildTimeline(days, now.date);
  if (!tl) return [];
  const nowAbs = dayDiff(tl.base, now.date) * 1440 + now.min + now.sec / 60;
  const at = (slot: number) => pointText(tl, slot, now.date);
  return findBlocks(tl.slots)
    .filter((b) => b.hardStart !== null && b.hardEnd! * SLOT_MIN > nowAbs)
    .slice(0, limit)
    .map((b) => {
      const s = b.hardStart! * SLOT_MIN;
      const e = b.hardEnd! * SLOT_MIN;
      return {
        from: at(b.hardStart!),
        to: at(b.hardEnd!),
        maybeFrom: b.start < b.hardStart! && s > nowAbs ? at(b.start) : null,
        inMin: s - nowAbs,
        leftMin: e - nowAbs,
        durMin: e - s,
        current: s <= nowAbs,
        open: b.hardEnd! >= tl.slots.length
      };
    });
}

/** Скільки слотів поспіль на початку дня того ж виду (для продовження відрізка через північ). */
export function leadingRun(slots: string | undefined, kind: string): number {
  if (!slots) return 0;
  let n = 0;
  while (n < slots.length && slots[n] === kind) n++;
  return n;
}
