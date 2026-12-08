import { useBootstrap, useFreshness } from '../../api/hooks';
import type { ChangeRec } from '../../api/types';
import { Skeleton, timeAgo } from '../../components/ui';
import { dayLabel, kyivNow } from '../../lib/schedule';
import { Timeline } from '../now/Timeline';

const KIND: Record<ChangeRec['kind'], string> = {
  tomorrow: 'Новий графік',
  new: 'Новий графік',
  changed: 'Зміна'
};

export function HistoryScreen() {
  const q = useBootstrap();
  const fresh = useFreshness(q.dataUpdatedAt, q.errorUpdatedAt);
  if (!q.data || fresh === 'loading') return <Skeleton blocks={[56, 120, 120]} />;
  const today = kyivNow().date;
  const list = q.data.changes;

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Історія</h1>
      </header>
      {!list.length && <p className="muted center pad">Змін графіка ще не було. Тут з'являтимуться нові графіки й зміни.</p>}
      {list.map((c, i) => (
        <section key={`${c.at}-${c.date}-${i}`} className="card change">
          <div className="row-between">
            <span className={`kind-chip ${c.kind}`}>{KIND[c.kind] ?? c.kind}</span>
            <span className="small muted">{timeAgo(c.at)}</span>
          </div>
          <p className="change-day">Графік на {dayLabel(c.date, today)}</p>
          <p className="small change-summary">{c.summary}</p>
          {c.before && (
            <div className="change-row">
              <span className="small muted">було</span>
              <Timeline slots={c.before} small />
            </div>
          )}
          {c.before ? (
            <div className="change-row">
              <span className="small muted">стало</span>
              <Timeline slots={c.after} small />
            </div>
          ) : (
            <Timeline slots={c.after} small />
          )}
        </section>
      ))}
    </div>
  );
}
