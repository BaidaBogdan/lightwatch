import { useEffect, useSyncExternalStore } from 'react';

// Короткі підтвердження дій («Збережено») — один тост за раз.
type Toast = { id: number; text: string } | null;
let current: Toast = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(text: string) {
  current = { id: ++seq, text };
  emit();
}

export function ToastHost() {
  const t = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current
  );
  useEffect(() => {
    if (!t) return;
    const timer = setTimeout(() => {
      if (current?.id === t.id) {
        current = null;
        emit();
      }
    }, 2200);
    return () => clearTimeout(timer);
  }, [t]);
  return t ? (
    <div className="toast" role="status" key={t.id}>
      {t.text}
    </div>
  ) : null;
}
