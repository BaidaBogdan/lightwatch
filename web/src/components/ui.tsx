import type { ReactNode } from 'react';

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

/** Заглушка, поки вперше вантажаться дані. */
export function Skeleton({ blocks = [150, 110, 110] }: { blocks?: number[] }) {
  return (
    <div className="screen" aria-busy="true" aria-label="Завантаження">
      {blocks.map((h, i) => (
        <div key={i} className="skeleton" style={{ height: h }} />
      ))}
    </div>
  );
}

/** '21:45' або 'вчора 21:45' з ISO-мітки. */
export function timeAgo(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const hm = d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' });
  return sameDay ? hm : `${d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'short', timeZone: 'Europe/Kyiv' })} ${hm}`;
}
