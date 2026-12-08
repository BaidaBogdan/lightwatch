import { durationText, hmOf, leadingRun, periods, SLOT_MIN } from '../../lib/schedule';

const LABEL = { '0': 'Світло є', '1': 'Без світла', '2': 'Перемикання' } as const;

/** Сірі півгодини: між відключенням і світлом — це вмикання, перед відключенням — можуть вимкнути раніше. */
function greyNote(prev?: string, next?: string) {
  if (prev === '1') return 'світло можуть увімкнути будь-коли';
  if (next === '1') return 'можуть вимкнути раніше';
  return 'можливо без світла';
}

/**
 * Розклад дня списком: кожен відрізок — рядок; поточний підсвічено з прогресом.
 * nextSlots — графік наступного дня: останній відрізок, що триває після 24:00, показуємо до справжнього кінця.
 */
export function ScheduleList({ slots, nowMin, nextSlots }: { slots: string; nowMin?: number; nextSlots?: string }) {
  const parts = periods(slots);
  return (
    <ol className="sched">
      {parts.map((p, i) => {
        const from = p.start * SLOT_MIN;
        const dayEnd = p.end * SLOT_MIN;
        const ext = i === parts.length - 1 ? leadingRun(nextSlots, p.kind) * SLOT_MIN : 0;
        const to = dayEnd + ext;
        const past = nowMin != null && dayEnd <= nowMin;
        const current = nowMin != null && from <= nowMin && nowMin < dayEnd;
        const progress = current ? ((nowMin! - from) / (to - from)) * 100 : 0;
        return (
          <li key={p.start} className={`sched-row k${p.kind}${past ? ' past' : ''}${current ? ' current' : ''}`}>
            <span className="sched-bar" />
            <div className="sched-main">
              <div className="sched-time">
                {hmOf(from)} – {ext ? <>{hmOf(ext)} <span className="sched-next">завтра</span></> : hmOf(to)}
              </div>
              <div className="sched-label">
                {LABEL[p.kind]}
                {p.kind === '2' && <span className="muted"> · {greyNote(parts[i - 1]?.kind, parts[i + 1]?.kind)}</span>}
              </div>
              {current && (
                <div className="sched-progress">
                  <span style={{ width: `${progress}%` }} />
                </div>
              )}
            </div>
            <div className="sched-side">
              {current ? (
                <span className="now-badge">ще {durationText(to - nowMin!)}</span>
              ) : (
                <span className="muted">{durationText(to - from)}</span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
