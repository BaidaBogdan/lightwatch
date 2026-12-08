import type { DayRec } from '../lib/schedule';

export interface ChangeRec {
  at: string;
  date: string;
  kind: 'tomorrow' | 'new' | 'changed';
  before: string;
  after: string;
  summary: string;
}

export interface Bootstrap {
  address: { cityId: string; streetId: string; building: string; group: string; label: string };
  group: string;
  days: Record<string, DayRec>;
  lastFetchAt: string;
  lastOkAt: string;
  errorCount: number;
  lastError: string;
  changes: ChangeRec[];
  serverNow: string;
}

export interface PushPrefs {
  name: string;
  /** за скільки хвилин попереджати */
  leads: number[];
  changes: boolean;
  tomorrow: boolean;
  grey: boolean;
  restore: boolean;
  /** збій синхронізації з сайтом обленерго */
  sync: boolean;
  /** тихі години 'ГГ:ХХ-ГГ:ХХ' або '' — вимкнено */
  quiet: string;
}
