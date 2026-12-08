import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState } from 'react';
import { call, type Config, loadSnapshot, saveSnapshot, snapshotAt } from './client';
import type { Bootstrap } from './types';

export const ConfigContext = createContext<{ cfg: Config; logout: () => void } | null>(null);

export function useConfig() {
  const c = useContext(ConfigContext);
  if (!c) throw new Error('ConfigContext');
  return c;
}

export const BOOT_KEY = ['bootstrap'];

/** Графік з бекенду; кешується в localStorage, оновлюється кожні 5 хв і при поверненні в апку. */
export function useBootstrap() {
  const { cfg } = useConfig();
  return useQuery({
    queryKey: BOOT_KEY,
    queryFn: async () => {
      const b = await call<Bootstrap>(cfg, 'bootstrap');
      saveSnapshot(b);
      return b;
    },
    initialData: loadSnapshot,
    initialDataUpdatedAt: snapshotAt,
    refetchInterval: 5 * 60 * 1000
  });
}

/** Примусове оновлення з сайту обленерго (бекенд обмежує раз на хвилину). */
export function useRefresh() {
  const { cfg } = useConfig();
  const qc = useQueryClient();
  return async () => {
    const b = await call<Bootstrap>(cfg, 'refresh');
    saveSnapshot(b);
    qc.setQueryData(BOOT_KEY, b);
    return b;
  };
}

const STALE_MS = 60_000;
const WAIT_MS = 10_000;

/**
 * Чи можна показувати дані, чи ще чекаємо свіжих.
 * При відкритті апки й поверненні в неї: якщо дані старші за хвилину — 'loading', поки не прийдуть нові
 * (або 10 с / помилка — тоді 'old': показуємо збережене з позначкою). Фонові оновлення екран не блокують.
 */
export function useFreshness(dataUpdatedAt: number, errorUpdatedAt: number): 'ready' | 'loading' | 'old' {
  const [resumedAt, setResumedAt] = useState(() => Date.now());
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        setResumedAt(Date.now());
        setTimedOut(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const waiting = dataUpdatedAt < resumedAt - STALE_MS;
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setTimedOut(true), WAIT_MS);
    return () => clearTimeout(t);
  }, [waiting, resumedAt]);
  if (!waiting) return 'ready';
  return errorUpdatedAt >= resumedAt || timedOut ? 'old' : 'loading';
}
