import type { Bootstrap } from './types';

export interface Config {
  apiUrl: string;
  token: string;
}

const CONFIG_KEY = 'lightwatch.config';
const SNAPSHOT_KEY = 'lightwatch.snapshot';

export function loadConfig(): Config | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null');
    return c && c.apiUrl && c.token ? c : null;
  } catch {
    return null;
  }
}

export function saveConfig(c: Config | null) {
  if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  else {
    localStorage.removeItem(CONFIG_KEY);
    localStorage.removeItem(SNAPSHOT_KEY);
  }
}

/** Останній отриманий графік — щоб апка показувала його миттєво й без мережі. */
export function loadSnapshot(): Bootstrap | undefined {
  try {
    return JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveSnapshot(b: Bootstrap) {
  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(b));
  localStorage.setItem(SNAPSHOT_KEY + '.at', String(Date.now()));
}

/** Коли збережено знімок (мс), 0 — невідомо. */
export function snapshotAt(): number {
  return Number(localStorage.getItem(SNAPSHOT_KEY + '.at')) || 0;
}

export class ApiError extends Error {}

/** Apps Script: POST з text/plain (без CORS preflight), JSON у тілі. */
export async function call<T>(cfg: Config, action: string, params: object = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(cfg.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: cfg.token, action, ...params }),
      redirect: 'follow'
    });
  } catch {
    throw new ApiError('Немає зʼєднання з сервером');
  }
  let json: { ok: boolean; data?: T; error?: string };
  try {
    json = await res.json();
  } catch {
    throw new ApiError(`Сервер повернув не JSON (HTTP ${res.status}). Перевір URL розгортання.`);
  }
  if (!json.ok) throw new ApiError(json.error || 'Невідома помилка');
  return json.data as T;
}
