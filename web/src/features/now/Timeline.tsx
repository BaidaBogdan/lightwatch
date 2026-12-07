import { findBlocks, hmOf, SLOT_MIN } from '../../lib/schedule';

const LABELS = [0, 6, 12, 18, 24];

/** Смуга доби з 48 півгодинних сегментів; nowMin — маркер «зараз» (лише для сьогодні). */
export function Timeline({ slots, nowMin, small }: { slots: string; nowMin?: number; small?: boolean }) {
  return (
    <div className={`timeline${small ? ' small' : ''}`}>
      <div className="tl-bar" role="img" aria-label={`Графік: ${describe(slots)}`}>
        {Array.from(slots, (c, i) => (
          <span key={i} className={`tl-seg s${c}${i % 2 ? '' : ' hour'}${nowMin != null && (i + 1) * SLOT_MIN <= nowMin ? ' past' : ''}`} />
        ))}
        {nowMin != null && <span className="tl-now" style={{ left: `${(nowMin / 1440) * 100}%` }} />}
      </div>
      {!small && (
        <div className="tl-labels">
          {LABELS.map((h) => (
            <span key={h} style={{ left: `${(h / 24) * 100}%` }}>
              {String(h).padStart(2, '0')}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function describe(slots: string) {
  const b = findBlocks(slots).filter((x) => x.hardStart !== null);
  if (!b.length) return 'без відключень';
  return b.map((x) => `без світла ${hmOf(x.hardStart! * SLOT_MIN)}–${hmOf(x.hardEnd! * SLOT_MIN)}`).join(', ');
}
