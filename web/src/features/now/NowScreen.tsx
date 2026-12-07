import { useEffect, useState } from 'react';
import { useBootstrap, useRefresh } from '../../api/hooks';
import { Skeleton, timeAgo } from '../../components/ui';
import { toast } from '../../components/Toast';
import { addDays, currentStatus, durationText, kyivNow, type Status, weekdayLabel } from '../../lib/schedule';
import { DayCard } from './DayCard';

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

export function NowScreen() {
  const q = useBootstrap();
  const refresh = useRefresh();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const b = q.data;

  if (!b) {
    return q.error ? <p className="error pad center">{(q.error as Error).message}</p> : <Skeleton />;
  }

  const today = now.date;
  const tomorrow = addDays(today, 1);
  const status = currentStatus(b.days, now);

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

      <StatusCard status={status} />

      {b.errorCount > 0 && (
        <div className="banner err">
          Не вдається оновити графік ({b.lastError}). Показуємо останній відомий — від {timeAgo(b.lastOkAt)}.
        </div>
      )}

      {b.days[today] ? (
        <DayCard title="Сьогодні" sub={weekdayLabel(today)} slots={b.days[today].slots} nowMin={now.min + now.sec / 60} />
      ) : (
        <section className="card">
          <h2>Сьогодні</h2>
          <p className="muted small">Графіка на сьогодні немає — схоже, відключення за чергами зараз не застосовуються.</p>
        </section>
      )}

      {b.days[tomorrow] ? (
        <DayCard title="Завтра" sub={weekdayLabel(tomorrow)} slots={b.days[tomorrow].slots} />
      ) : (
        <section className="card tomorrow-empty">
          <h2>Завтра</h2>
          <p className="muted small">Графік ще не опубліковано. Зазвичай він з'являється ввечері — прийде сповіщення.</p>
        </section>
      )}

      <Legend />

      <div className="refresh-row">
        <span className="small muted">Перевірено о {timeAgo(b.lastFetchAt)}</span>
        <button className="btn link" onClick={onRefresh} disabled={busy || q.isFetching}>
          {busy ? 'Оновлюю…' : 'Оновити'}
        </button>
      </div>
    </div>
  );
}

function StatusCard({ status }: { status: Status }) {
  let cls = 'on';
  let icon = '💡';
  let title = '';
  let sub: React.ReactNode = null;
  let big: string | null = null;

  switch (status.kind) {
    case 'unknown':
      cls = 'unknown';
      icon = '❔';
      title = 'Графіка немає';
      sub = 'Даних про відключення на сьогодні немає';
      break;
    case 'on':
      title = 'Світло є';
      if (status.next) {
        big = durationText(status.next.inMin);
        sub = (
          <>
            до відключення о <b>{status.next.at}</b>
            {status.next.maybeAt && <span className="muted"> (можливо з {status.next.maybeAt})</span>}
          </>
        );
      } else {
        sub = status.tail ? 'Відключень більше не заплановано' : 'Сьогодні відключень більше немає';
      }
      break;
    case 'off':
      cls = 'off';
      icon = '🕯️';
      title = 'Світла немає';
      big = status.open ? null : durationText(status.inMin);
      sub = status.open ? (
        <>
          за графіком щонайменше до <b>{status.until}</b>
        </>
      ) : (
        <>
          до увімкнення о <b>{status.until}</b>
          {status.maybeUntil && <span className="muted"> (перемикання до {status.maybeUntil})</span>}
        </>
      );
      break;
    case 'switch-before':
      cls = 'maybe';
      icon = '⚠️';
      title = 'Можливе відключення';
      big = status.offAt ? durationText(status.inMin) : null;
      sub = status.offAt ? (
        <>
          час на перемикання, за графіком без світла з <b>{status.offAt}</b>
        </>
      ) : (
        <>
          час на перемикання до <b>{status.until}</b>
        </>
      );
      break;
    case 'switch-after':
      cls = 'maybe';
      icon = '🔌';
      title = 'Світло повертається';
      big = durationText(status.inMin);
      sub = (
        <>
          перемикання, світло має бути до <b>{status.until}</b>
        </>
      );
      break;
  }

  return (
    <section className={`card status ${cls}`} aria-live="polite">
      <div className="status-icon" aria-hidden>
        {icon}
      </div>
      <div className="status-main">
        <div className="status-title">{title}</div>
        {big && <div className="status-big">{big}</div>}
        {sub && <div className="status-sub">{sub}</div>}
      </div>
    </section>
  );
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
        відключення
      </span>
      <span>
        <i className="dot s2" />
        перемикання (можливе)
      </span>
    </div>
  );
}
