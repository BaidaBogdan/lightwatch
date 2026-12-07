import type { ReactNode } from 'react';
import { periods, SLOT_MIN } from '../../lib/schedule';

const SIZE = 320;
const C = SIZE / 2;
const R = 118; // радіус кільця
const W = 30; // товщина кільця
const GAP = 0.7; // градуси між відрізками

/** Хвилини доби → точка на колі (00:00 зверху, за годинниковою стрілкою). */
function point(min: number, r: number) {
  const a = ((min / 1440) * 360 - 90) * (Math.PI / 180);
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
}

function arc(fromMin: number, toMin: number, r: number) {
  const span = ((toMin - fromMin) / 1440) * 360;
  const g = span > GAP * 3 ? GAP / 2 : 0;
  const a = point(fromMin + (g / 360) * 1440, r);
  const b = point(toMin - (g / 360) * 1440, r);
  const large = span - 2 * g > 180 ? 1 : 0;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

/**
 * Циферблат доби: дуги «світло є / немає / перемикання», стрілка «зараз».
 * children — текст у центрі.
 */
export function Dial({ slots, nowMin, children, empty }: { slots?: string; nowMin?: number; children?: ReactNode; empty?: boolean }) {
  const parts = slots ? periods(slots) : [];
  const now = nowMin != null ? point(nowMin, R) : null;

  return (
    <div className="dial">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Графік на добу">
        <defs>
          <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="7" className="hatch-bg" />
            <rect width="3" height="7" className="hatch-fg" />
          </pattern>
        </defs>

        {(empty || !parts.length) && <circle cx={C} cy={C} r={R} className="ring-empty" strokeWidth={W} fill="none" />}

        {parts.length === 1 ? (
          <circle cx={C} cy={C} r={R} className={`ring k${parts[0].kind}`} strokeWidth={W} fill="none" />
        ) : (
          parts.map((p) => (
            <path key={p.start} d={arc(p.start * SLOT_MIN, p.end * SLOT_MIN, R)} className={`ring k${p.kind}`} strokeWidth={W} fill="none" />
          ))
        )}

        {/* минуле — притушене */}
        {nowMin != null && nowMin > 1 && (
          <path d={arc(0, Math.min(nowMin, 1439.9), R)} className="ring-past" strokeWidth={W + 1} fill="none" />
        )}

        {/* поділки годин і підписи */}
        {Array.from({ length: 24 }, (_, h) => {
          const a = point(h * 60, R - W / 2 - 5);
          const b = point(h * 60, R - W / 2 - (h % 3 ? 9 : 13));
          return <line key={h} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`tick${h % 3 ? '' : ' major'}`} />;
        })}
        {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => {
          const p = point(h * 60, R + W / 2 + 11);
          return (
            <text key={h} x={p.x} y={p.y} className="hour" textAnchor="middle" dominantBaseline="central">
              {String(h).padStart(2, '0')}
            </text>
          );
        })}

        {now && (
          <g className="now-hand">
            <line x1={point(nowMin!, R - W / 2 - 4).x} y1={point(nowMin!, R - W / 2 - 4).y} x2={point(nowMin!, R + W / 2 + 4).x} y2={point(nowMin!, R + W / 2 + 4).y} />
            <circle cx={now.x} cy={now.y} r={7} />
          </g>
        )}
      </svg>
      <div className="dial-center">{children}</div>
    </div>
  );
}
