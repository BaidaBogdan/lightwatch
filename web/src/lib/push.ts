import { call, type Config } from '../api/client';
import type { PushPrefs } from '../api/types';

export type PushSupport = { ok: true } | { ok: false; reason: 'install' | 'unsupported' | 'denied' };

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** На iPhone пуші доступні лише для апки, доданої на початковий екран (iOS 16.4+). */
export function pushSupport(): PushSupport {
  const has = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isIos() && !isStandalone()) return { ok: false, reason: 'install' };
  if (!has) return { ok: false, reason: 'unsupported' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  return { ok: true };
}

export const LEAD_CHOICES = [5, 10, 15, 30, 60, 120];

export interface LocalPush extends PushPrefs {
  enabled: boolean;
}

const DEFAULTS: LocalPush = { enabled: false, name: '', leads: [30], changes: true, tomorrow: true, grey: false, restore: false, sync: true, quiet: '00:00-07:00' };
const KEY = 'lightwatch.push';

export function loadPushPrefs(): LocalPush {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return DEFAULTS;
  }
}

function savePushPrefs(p: LocalPush) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/**
 * Застосовує налаштування: вимкнено → відписка; інакше дозвіл → підписка → збереження на сервері.
 * Перше ввімкнення викликати з обробника тапу (вимога iOS).
 */
export async function applyPushPrefs(cfg: Config, next: LocalPush): Promise<LocalPush> {
  if (!next.enabled) {
    const sub = await currentSubscription();
    if (sub) {
      await call(cfg, 'unsubscribePush', { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
  } else {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Сповіщення не дозволено. Увімкни їх у Параметри → Сповіщення → Світло.');
    const { publicKey } = await call<{ publicKey: string }>(cfg, 'pushKey');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    await call(cfg, 'subscribePush', {
      subscription: sub.toJSON(),
      name: next.name,
      leads: next.leads,
      changes: next.changes,
      tomorrow: next.tomorrow,
      grey: next.grey,
      restore: next.restore,
      sync: next.sync,
      quiet: next.quiet,
      app_url: location.origin + location.pathname
    });
  }
  savePushPrefs(next);
  return next;
}

/** Звіряє локальні налаштування з сервером (підписку могли видалити, напр. після 410). */
export async function syncPushPrefs(cfg: Config): Promise<LocalPush> {
  const local = loadPushPrefs();
  const sub = await currentSubscription().catch(() => null);
  if (!sub) {
    const next = { ...local, enabled: false };
    savePushPrefs(next);
    return next;
  }
  const server = await call<PushPrefs | null>(cfg, 'getPushPrefs', { endpoint: sub.endpoint });
  const next = server ? { ...local, ...server, enabled: true } : { ...local, enabled: false };
  savePushPrefs(next);
  return next;
}

export async function testPush(cfg: Config): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) throw new Error('Пристрій не підписаний — увімкни сповіщення ще раз');
  await call(cfg, 'testPush', { endpoint: sub.endpoint });
}
