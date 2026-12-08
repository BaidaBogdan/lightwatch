import { useEffect, useState } from 'react';
import { useBootstrap, useFreshness, useRefresh } from '../../api/hooks';
import { timeAgo } from '../../components/ui';
import { toast } from '../../components/Toast';
import {
  addDays,
  currentStatus,
  durationText,
  findBlocks,
  hmOf,
  hoursText,
  kyivNow,
  offHours,
  SLOT_MIN,
  type DayRec,
  type Status,
  weekdayLabel
} from '../../lib/schedule';
import { HourGrid } from './HourGrid';

/** Поточний київський час, оновлюється кожні 10 с і при поверненні в апку. */
function useNow() {
  const [now, setNow] = useState(() => kyivNow());
  useEffect(() => {
    const tick = () => setNow(kyivNow());
    const t = setInterval(tick, 10000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return now;
}

/** Сервер мав би перевіряти сайт кожні 5 хв; понад 20 хв тиші — тригер не працює. */
const stale = (iso: string) => !iso || Date.now() - Date.parse(iso) > 20 * 60000;

export function NowScreen() {
  const q = useBootstrap();
  const refresh = useRefresh();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const fresh = useFreshness(q.dataUpdatedAt, q.errorUpdatedAt);
  const b = q.data;

  if (!b) {
    return q.error ? <p className="error pad center">{(q.error as Error).message}</p> : <Loading />;
  }
  if (fresh === 'loading') return <Loading />;

  const today = now.date;
  const tomorrow = addDays(today, 1);
  const nowMin = now.min + now.sec / 60;

  const onRefresh = async () => {
    setBusy(true);
    try {
      await refresh();
      toast('Оновлено');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen">
      <header className="screen-header">
        <div>
          <h1>Світло</h1>
          <p className="small muted">
            {b.address.label} · черга {b.group}
          </p>
        </div>
      </header>

      {fresh === 'old' && (
        <div className="banner err">
          Не вдалося отримати свіжі дані — показуємо збережені від {timeAgo(new Date(q.dataUpdatedAt).toISOString())}.
        </div>
      )}

      {b.errorCount > 0 ? (
        <div className="banner err">
          Не вдається оновити графік ({b.lastError}). Показуємо останній відомий — від {timeAgo(b.lastOkAt)}.
        </div>
      ) : (
        stale(b.lastFetchAt) && (
          <div className="banner err">
            Графік не оновлювався з {timeAgo(b.lastFetchAt)} — автооновлення на сервері не працює. Показуємо останній відомий.
          </div>
        )
      )}

      <Hero status={currentStatus(b.days, now)} tomorrowKnown={!!b.days[tomorrow]} />

      <DayCard title="Сьогодні" date={today} rec={b.days[today]} nowMin={nowMin} />
      <DayCard title="Завтра" date={tomorrow} rec={b.days[tomorrow]} />

      <div className="refresh-row">
        <span className="small muted">Перевірено о {timeAgo(b.lastFetchAt)}</span>
        <button className="btn link" onClick={onRefresh} disabled={busy || q.isFetching}>
          {busy ? 'Оновлюю…' : 'Оновити'}
        </button>
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="screen" aria-busy="true">
      <p className="loading-note small muted">
        <span className="spinner" aria-hidden /> Оновлюю графік…
      </p>
      {[150, 220, 160].map((h, i) => (
        <div key={i} className="skeleton" style={{ height: h }} />
      ))}
    </div>
  );
}

// ---------- головна картка: що зараз ----------

interface HeroView {
  cls: 'on' | 'off' | 'maybe' | 'unknown';
  icon: string;
  title: string;
  /** головне речення: коли зміниться */
  line?: string;
  /** відлік */
  count?: string;
  note?: string;
}

function heroView(s: Status, tomorrowKnown: boolean): HeroView {
  switch (s.kind) {
    case 'unknown':
      return { cls: 'unknown', icon: '❔', title: 'Графіка на сьогодні немає', note: 'Схоже, відключення за чергами зараз не застосовуються.' };
    case 'on':
      if (!s.next) {
        return {
          cls: 'on',
          icon: '💡',
          title: 'Світло є',
          line: s.tail ? 'Відключень не заплановано ні сьогодні, ні завтра' : 'Сьогодні відключень більше немає',
          note: s.tail ? undefined : 'Графік на завтра ще не опубліковано'
        };
      }
      return {
        cls: 'on',
        icon: '💡',
        title: 'Світло є',
        line: `Вимкнуть о ${s.next.at}`,
        count: `через ${durationText(s.next.inMin)}`,
        note: s.next.maybeAt ? `Можуть вимкнути трохи раніше — з ${s.next.maybeAt}` : undefined
      };
    case 'off':
      if (s.open) {
        return {
          cls: 'off',
          icon: '🕯️',
          title: 'Світла немає',
          line: `За графіком щонайменше до ${s.until}`,
          note: tomorrowKnown ? undefined : 'Що далі — стане відомо з графіком на завтра'
        };
      }
      return {
        cls: 'off',
        icon: '🕯️',
        title: 'Світла немає',
        line: `Увімкнуть о ${s.until}`,
        count: `через ${durationText(s.inMin)}`,
        note: s.maybeUntil ? `Можуть увімкнути будь-коли до ${s.maybeUntil}` : undefined
      };
    case 'switch-before':
      if (s.offAt) {
        return {
          cls: 'maybe',
          icon: '⚠️',
          title: 'Світло є, але можуть вимкнути',
          line: `Точно вимкнуть о ${s.offAt}`,
          count: `через ${durationText(s.inMin)}`
        };
      }
      return { cls: 'maybe', icon: '⚠️', title: 'Можливе відключення', line: `Світло можуть вимкнути до ${s.until}` };
    case 'switch-after':
      return {
        cls: 'maybe',
        icon: '🔌',
        title: 'Світло вмикають',
        line: s.open ? `Мають увімкнути до ${s.until}` : `Увімкнуть не пізніше ${s.until}`,
        count: s.open ? undefined : `протягом ${durationText(s.inMin)}`
      };
  }
}

function Hero({ status, tomorrowKnown }: { status: Status; tomorrowKnown: boolean }) {
  const v = heroView(status, tomorrowKnown);
  return (
    <section className={`hero ${v.cls}`} aria-live="polite">
      <div className="hero-top">
        <span className="hero-icon" aria-hidden>
          {v.icon}
        </span>
        <span className="hero-title">{v.title}</span>
      </div>
      {v.line && <div className="hero-line">{v.line}</div>}
      {v.count && <div className="hero-count">{v.count}</div>}
      {v.note && <div className="hero-note">{v.note}</div>}
    </section>
  );
}

// ---------- картка дня: смуга + список відключень ----------

interface Row {
  key: number;
  range: string;
  note?: string;
  dur: string;
  state: 'past' | 'now' | 'next' | '';
  soft: boolean;
}

function rows(slots: string, nowMin?: number): Row[] {
  let nextMarked = false;
  return findBlocks(slots).map((b) => {
    const soft = b.hardStart === null;
    const s = (soft ? b.start : b.hardStart!) * SLOT_MIN;
    const e = (soft ? b.end : b.hardEnd!) * SLOT_MIN;
    let state: Row['state'] = '';
    if (nowMin != null) {
      if (b.end * SLOT_MIN <= nowMin) state = 'past';
      else if (b.start * SLOT_MIN <= nowMin) state = 'now';
      else if (!nextMarked) state = 'next';
      if (state === 'now' || state === 'next') nextMarked = true;
    }
    // сіра зона довкола: показуємо повний проміжок разом із нею
    const hasGrey = !soft && (b.start < b.hardStart! || b.end > b.hardEnd!);
    const note = soft ? 'сіра зона · можливе відключення' : hasGrey ? `із сірою зоною ${hmOf(b.start * SLOT_MIN)} – ${hmOf(b.end * SLOT_MIN)}` : undefined;
    return { key: b.start, range: `${hmOf(s)} – ${hmOf(e)}`, note, dur: durationText(e - s), state, soft };
  });
}

function DayCard({ title, date, rec, nowMin }: { title: string; date: string; rec?: DayRec; nowMin?: number }) {
  const head = (
    <div className="day-head">
      <h2>{title}</h2>
      <span className="small muted">{weekdayLabel(date)}</span>
    </div>
  );
  if (!rec) {
    return (
      <section className="card day">
        {head}
        <p className="muted small">Графік ще не опубліковано. Зазвичай він з'являється ввечері — прийде сповіщення.</p>
      </section>
    );
  }
  const list = rows(rec.slots, nowMin);
  return (
    <section className="card day">
      {head}
      <HourGrid slots={rec.slots} nowMin={nowMin} />
      {list.length === 0 ? (
        <p className="day-empty">✅ Відключень немає</p>
      ) : (
        <>
          <p className="day-sum">
            Без світла <b>{hoursText(offHours(rec.slots))}</b>
          </p>
          <ul className="outages">
            {list.map((r) => (
              <li key={r.key} className={`outage ${r.state}${r.soft ? ' soft' : ''}`}>
                <div className="o-main">
                  <span className="o-range">{r.range}</span>
                  {r.note && (
                    <span className="o-note">
                      <i className="dot s2" /> {r.note}
                    </span>
                  )}
                </div>
                <span className="o-side">{r.state === 'now' ? 'зараз' : r.state === 'past' ? 'минуло' : r.dur}</span>
              </li>
            ))}
          </ul>
          {/[2]/.test(rec.slots) && (
            <p className="day-foot">
              <i className="dot s2" /> Сіра зона — час на перемикання: світло можуть вимкнути трохи раніше або увімкнути трохи пізніше.
            </p>
          )}
        </>
      )}
    </section>
  );
}
