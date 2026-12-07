import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { call, type Config, loadSnapshot, saveSnapshot } from './client';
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
    initialDataUpdatedAt: 0,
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
