import { type ReactNode, useEffect, useState } from 'react';
import { useBootstrap, useRefresh } from '../../api/hooks';
import { Skeleton, timeAgo } from '../../components/ui';
import { toast } from '../../components/Toast';
import { addDays, currentStatus, durationText, findBlocks, hoursText, kyivNow, offHours, type Status, weekdayLabel } from '../../lib/schedule';
import { Dial } from './Dial';
import { ScheduleList } from './ScheduleList';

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

type Day = 'today' | 'tomorrow';

export function NowScreen() {
  const q = useBootstrap();
  const refresh = useRefresh();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState<Day>('today');
  const b = q.data;

  if (!b) {
    return q.error ? <p className="error pad center">{(q.error as Error).message}</p> : <Skeleton blocks={[56, 44, 340, 200]} />;
  }

  const today = now.date;
  const tomorrow = addDays(today, 1);
  const date = day === 'today' ? today : tomorrow;
  const rec = b.days[date];
  const nowMin = day === 'today' ? now.min + now.sec / 60 : undefined;
  const dayHours = (d: string) => (b.days[d] ? hoursText(offHours(b.days[d].slots)) : null);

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

      {b.errorCount > 0 && (
        <div className="banner err">
          Не вдається оновити графік ({b.lastError}). Показуємо останній відомий — від {timeAgo(b.lastOkAt)}.
        </div>
      )}

      <div className="segmented wide day-tabs" role="tablist">
        {(['today', 'tomorrow'] as Day[]).map((d) => {
          const h = dayHours(d === 'today' ? today : tomorrow);
          return (
            <button key={d} role="tab" aria-selected={day === d} className={day === d ? 'active' : ''} onClick={() => setDay(d)}>
              {d === 'today' ? 'Сьогодні' : 'Завтра'}
              <span className="tab-sub">{h === null ? 'ще немає' : h === '0 год' ? 'без відключень' : `${h} без світла`}</span>
            </button>
          );
        })}
      </div>

      <section className="card dial-card">
        <Dial slots={rec?.slots} nowMin={rec ? nowMin : undefined} empty={!rec}>
          {day === 'today' ? <StatusCenter status={currentStatus(b.days, now)} /> : <DayCenter slots={rec?.slots} />}
        </Dial>
        <p className="dial-date">{weekdayLabel(date)}</p>
        <Legend />
      </section>

      {rec ? (
        <section className="card">
          <h2>Розклад</h2>
          <ScheduleList slots={rec.slots} nowMin={nowMin} />
        </section>
      ) : (
        <section className="card">
          <p className="muted small">
            {day === 'today'
              ? 'Графіка на сьогодні немає — схоже, відключення за чергами зараз не застосовуються.'
              : 'Графік на завтра ще не опубліковано. Зазвичай він з\'являється ввечері — прийде сповіщення.'}
          </p>
        </section>
      )}

      <div className="refresh-row">
        <span className="small muted">Перевірено о {timeAgo(b.lastFetchAt)}</span>
        <button className="btn link" onClick={onRefresh} disabled={busy || q.isFetching}>
          {busy ? 'Оновлюю…' : 'Оновити'}
        </button>
      </div>
    </div>
  );
}

function Center({ cls, title, big, sub }: { cls: string; title: string; big?: string | null; sub?: ReactNode }) {
  return (
    <div className={`center ${cls}`} aria-live="polite">
      <div className="c-title">{title}</div>
      {big && <div className="c-big">{big}</div>}
      {sub && <div className="c-sub">{sub}</div>}
    </div>
  );
}

function StatusCenter({ status }: { status: Status }) {
  switch (status.kind) {
    case 'unknown':
      return <Center cls="unknown" title="Графіка немає" sub="на сьогодні" />;
    case 'on':
      return status.next ? (
        <Center
          cls="on"
          title="💡 Світло є"
          big={durationText(status.next.inMin)}
          sub={
            <>
              до відключення о <b>{status.next.at}</b>
              {status.next.maybeAt && <span className="muted"> (можливо з {status.next.maybeAt})</span>}
            </>
          }
        />
      ) : (
        <Center cls="on" title="💡 Світло є" sub={status.tail ? 'відключень більше не заплановано' : 'сьогодні відключень більше немає'} />
      );
    case 'off':
      return status.open ? (
        <Center cls="off" title="🕯️ Світла немає" sub={<>за графіком щонайменше до <b>{status.until}</b></>} />
      ) : (
        <Center
          cls="off"
          title="🕯️ Світла немає"
          big={durationText(status.inMin)}
          sub={
            <>
              до увімкнення о <b>{status.until}</b>
              {status.maybeUntil && <span className="muted"> (до {status.maybeUntil})</span>}
            </>
          }
        />
      );
    case 'switch-before':
      return status.offAt ? (
        <Center cls="maybe" title="⚠️ Перемикання" big={durationText(status.inMin)} sub={<>до відключення о <b>{status.offAt}</b></>} />
      ) : (
        <Center cls="maybe" title="⚠️ Можливе відключення" sub={<>перемикання до <b>{status.until}</b></>} />
      );
    case 'switch-after':
      return <Center cls="maybe" title="🔌 Повертається" big={durationText(status.inMin)} sub={<>світло має бути до <b>{status.until}</b></>} />;
  }
}

function DayCenter({ slots }: { slots?: string }) {
  if (!slots) return <Center cls="unknown" title="Завтра" sub="графік ще не опубліковано" />;
  const h = offHours(slots);
  const n = findBlocks(slots).filter((b) => b.hardStart !== null).length;
  if (!h) return <Center cls="on" title="Завтра" big="0 год" sub="без відключень" />;
  return <Center cls="off" title="Завтра" big={hoursText(h)} sub={`без світла · ${n} ${n % 10 >= 1 && n % 10 <= 4 && (n % 100 < 11 || n % 100 > 14) ? 'відключення' : 'відключень'}`} />;
}

function Legend() {
  return (
    <div className="legend">
      <span>
        <i className="dot s0" />
        світло є
      </span>
      <span>
        <i className="dot s1" />
        немає
      </span>
      <span>
        <i className="dot s2" />
        перемикання
      </span>
    </div>
  );
}
