import { hmOf, SLOT_MIN } from '../../lib/schedule';

const KIND = { '0': 'on', '1': 'off', '2': 'gr' } as const;
const WORD = { '0': 'світло є', '1': 'без світла', '2': 'сіра зона' } as const;

/**
 * Доба сіткою 6×4: клітинка — година з підписом. Якщо половини години різні (11:30 — вимкнення),
 * клітинка ділиться навпіл. nowMin (лише сьогодні) — минулі години притушені, поточна в рамці.
 */
export function HourGrid({ slots, nowMin }: { slots: string; nowMin?: number }) {
  return (
    <div className="hgrid" role="list">
      {Array.from({ length: 24 }, (_, h) => {
        const a = (slots[h * 2] || '0') as keyof typeof KIND;
        const b = (slots[h * 2 + 1] || '0') as keyof typeof KIND;
        const past = nowMin != null && (h + 1) * 60 <= nowMin;
        const current = nowMin != null && h * 60 <= nowMin && nowMin < (h + 1) * 60;
        const label =
          a === b
            ? `${hmOf(h * 60)}–${hmOf((h + 1) * 60)}: ${WORD[a]}`
            : `${hmOf(h * 60)}–${hmOf(h * 60 + SLOT_MIN)}: ${WORD[a]}, ${hmOf(h * 60 + SLOT_MIN)}–${hmOf((h + 1) * 60)}: ${WORD[b]}`;
        return (
          <div
            key={h}
            role="listitem"
            aria-label={label}
            title={label}
            className={`hcell${past ? ' past' : ''}${current ? ' now' : ''}${a === b ? ` ${KIND[a]}` : ' split'}`}
          >
            {a !== b && (
              <>
                <span className={`half l ${KIND[a]}`} />
                <span className={`half r ${KIND[b]}`} />
              </>
            )}
            <span className="hnum">{String(h).padStart(2, '0')}</span>
          </div>
        );
      })}
    </div>
  );
}
