// Лінійні іконки таб-бару (24×24, колір — currentColor).
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const BoltIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden {...P}>
    <path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12l1-8Z" />
  </svg>
);

export const HistoryIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden {...P}>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
    <path d="M3.5 4v4h4" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

export const BellIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden {...P}>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2Z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </svg>
);
