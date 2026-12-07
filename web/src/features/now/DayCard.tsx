import { type Block, findBlocks, hmOf, hoursText, offHours, SLOT_MIN } from '../../lib/schedule';
import { Timeline } from './Timeline';

/** Картка дня: смуга + список відключень. */
export function DayCard({ title, sub, slots, nowMin }: { title: string; sub?: string; slots: string; nowMin?: number }) {
  const blocks = findBlocks(slots);
  const hours = offHours(slots);
  return (
    <section className="card day-card">
      <div className="row-between day-head">
        <div>
          <h2>{title}</h2>
          {sub && <p className="small muted">{sub}</p>}
        </div>
        <span className={`hours-pill${hours ? '' : ' zero'}`}>{hours ? `${hoursText(hours)} без світла` : 'без відключень'}</span>
      </div>
      <Timeline slots={slots} nowMin={nowMin} />
      {blocks.length > 0 && (
        <ul className="outages">
          {blocks.map((b) => (
            <BlockRow key={b.start} b={b} nowMin={nowMin} />
          ))}
        </ul>
      )}
    </section>
  );
}

function BlockRow({ b, nowMin }: { b: Block; nowMin?: number }) {
  const t = (slot: number) => hmOf(slot * SLOT_MIN);
  const past = nowMin != null && b.end * SLOT_MIN <= nowMin;
  const active = nowMin != null && b.start * SLOT_MIN <= nowMin && nowMin < b.end * SLOT_MIN;
  if (b.hardStart === null) {
    return (
      <li className={`outage maybe${past ? ' past' : ''}${active ? ' active' : ''}`}>
        <span className="dot s2" />
        <span className="o-time">
          {t(b.start)}–{t(b.end)}
        </span>
        <span className="o-note">можливе (перемикання)</span>
      </li>
    );
  }
  const notes = [];
  if (b.start < b.hardStart) notes.push(`з ${t(b.start)}`);
  if (b.end > b.hardEnd!) notes.push(`до ${t(b.end)}`);
  return (
    <li className={`outage${past ? ' past' : ''}${active ? ' active' : ''}`}>
      <span className="dot s1" />
      <span className="o-time">
        {t(b.hardStart)}–{t(b.hardEnd!)}
      </span>
      <span className="o-note">
        {hoursText(((b.hardEnd! - b.hardStart) * SLOT_MIN) / 60)}
        {notes.length > 0 && <span className="muted"> · перемикання {notes.join(', ')}</span>}
      </span>
    </li>
  );
}
