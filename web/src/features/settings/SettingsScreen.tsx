import { useEffect, useRef, useState } from 'react';
import { useBootstrap, useConfig } from '../../api/hooks';
import { toast } from '../../components/Toast';
import { applyPushPrefs, LEAD_CHOICES, loadPushPrefs, type LocalPush, pushSupport, syncPushPrefs, testPush } from '../../lib/push';

export function SettingsScreen() {
  const { cfg, logout } = useConfig();
  const { data } = useBootstrap();
  const host = (() => {
    try {
      return new URL(cfg.apiUrl).host;
    } catch {
      return cfg.apiUrl;
    }
  })();

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Сповіщення</h1>
      </header>

      <Notifications />

      <section className="card">
        <h2>Адреса</h2>
        <p className="small">
          {data?.address.label ?? '—'}
          <br />
          <span className="muted">
            Черга ГПВ {data?.group ?? '—'} · джерело: poweron.toe.com.ua
          </span>
        </p>
        <p className="muted small top8">Сервер: {host}</p>
      </section>

      <button
        className="btn link danger"
        onClick={() => {
          if (confirm('Відключити апку від сервера? Потрібно буде знову ввести URL і токен.')) logout();
        }}
      >
        Відключитись від сервера
      </button>
      <p className="muted small center">Версія {__BUILD__}</p>
    </div>
  );
}

const leadText = (m: number) => (m < 60 ? `${m} хв` : `${m / 60} год`);

function Notifications() {
  const { cfg } = useConfig();
  /** застосоване на сервері */
  const [prefs, setPrefs] = useState(loadPushPrefs);
  /** те, що на екрані; зміни у ввімкнених сповіщеннях зберігаються з затримкою */
  const [draft, setDraft] = useState(prefs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const support = pushSupport();
  const saving = useRef(Promise.resolve());

  // звіряємось із сервером: підписку могли прибрати
  useEffect(() => {
    if (!support.ok) return;
    syncPushPrefs(cfg)
      .then((p) => {
        setPrefs(p);
        setDraft(p);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg]);

  async function apply(next: LocalPush, onFail?: () => void, okMsg?: string) {
    setBusy(true);
    setError('');
    const run = saving.current.then(async () => {
      try {
        setPrefs(await applyPushPrefs(cfg, next));
        if (okMsg) toast(okMsg);
      } catch (e) {
        setError((e as Error).message);
        onFail?.();
      } finally {
        setBusy(false);
      }
    });
    saving.current = run;
    return run;
  }

  useEffect(() => {
    if (!draft.enabled || !prefs.enabled) return;
    if (JSON.stringify(draft) === JSON.stringify(prefs)) return;
    const t = setTimeout(() => void apply(draft, undefined, 'Збережено'), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, prefs]);

  // головний перемикач — одразу (iOS просить дозвіл лише з обробника тапу)
  const toggle = () => {
    const next = { ...draft, enabled: !draft.enabled };
    setDraft(next);
    void apply(next, () => setDraft(prefs), next.enabled ? 'Сповіщення увімкнено' : 'Сповіщення вимкнено');
  };
  const set = (patch: Partial<LocalPush>) => {
    setError('');
    setDraft((d) => ({ ...d, ...patch }));
  };
  const toggleLead = (m: number) =>
    set({ leads: draft.leads.includes(m) ? draft.leads.filter((x) => x !== m) : [...draft.leads, m].sort((a, b) => b - a) });

  if (!support.ok) {
    return (
      <section className="card">
        <h2>Пуш-сповіщення</h2>
        <p className="small">
          {support.reason === 'install' && (
            <>
              На iPhone сповіщення працюють лише з початкового екрана: у Safari <b>Поділитися → На початковий екран</b>, відкрий апку звідти й
              повернись сюди.
            </>
          )}
          {support.reason === 'unsupported' && 'Цей браузер не підтримує пуш-сповіщення.'}
          {support.reason === 'denied' && 'Сповіщення заборонено. Дозволь їх у Параметри → Сповіщення → Світло.'}
        </p>
      </section>
    );
  }

  const live = prefs.enabled && draft.enabled;

  return (
    <>
      <section className="card">
        <div className="row-between">
          <div>
            <b>Пуш-сповіщення</b>
            <p className="muted small">на цьому пристрої</p>
          </div>
          <button
            role="switch"
            aria-checked={draft.enabled}
            aria-label="Пуш-сповіщення"
            className={`switch ${draft.enabled ? 'on' : ''}`}
            disabled={busy}
            onClick={toggle}
          />
        </div>
        {error && <p className="error top8">{error}</p>}
        {live && (
          <button
            className="btn link pad0"
            onClick={() =>
              void testPush(cfg)
                .then(() => toast('Тестове сповіщення надіслано'))
                .catch((e) => setError((e as Error).message))
            }
          >
            Надіслати тестове
          </button>
        )}
      </section>

      <fieldset className="card plain" disabled={!draft.enabled}>
        <h2>Попередити про відключення за</h2>
        <div className="chips">
          {LEAD_CHOICES.map((m) => (
            <button key={m} type="button" className={`chip-btn${draft.leads.includes(m) ? ' on' : ''}`} onClick={() => toggleLead(m)}>
              {leadText(m)}
            </button>
          ))}
        </div>
        <p className="muted small top8">
          {draft.leads.length
            ? `Прийде ${draft.leads.length > 1 ? 'кілька попереджень' : 'одне попередження'} перед кожним відключенням.`
            : 'Без попереджень перед відключенням.'}
        </p>
      </fieldset>

      <fieldset className="card plain" disabled={!draft.enabled}>
        <h2>Також повідомляти</h2>
        <Toggle label="Графік на завтра" hint="коли його опублікують (зазвичай ввечері)" on={draft.tomorrow} set={(v) => set({ tomorrow: v })} />
        <Toggle label="Зміни графіка" hint="на сьогодні й на завтра — що було і що стало" on={draft.changes} set={(v) => set({ changes: v })} />
        <Toggle
          label="Час на перемикання"
          hint="попереджати від початку сірих півгодин (можлива відсутність світла)"
          on={draft.grey}
          set={(v) => set({ grey: v })}
        />
        <Toggle label="Світло має з'явитися" hint="у кінці відключення за графіком" on={draft.restore} set={(v) => set({ restore: v })} />
        <Toggle
          label="Збій оновлення"
          hint="сайт обленерго не відповідає ~15 хв — графік може бути застарілим; і коли знову працює"
          on={draft.sync}
          set={(v) => set({ sync: v })}
        />
      </fieldset>

      <Quiet value={draft.quiet} disabled={!draft.enabled} set={(quiet) => set({ quiet })} />

      <fieldset className="card plain" disabled={!draft.enabled}>
        <label className="field">
          <span>Назва пристрою (для себе)</span>
          <input value={draft.name} maxLength={40} placeholder="Напр. «Мамин iPhone»" onChange={(e) => set({ name: e.target.value })} />
        </label>
      </fieldset>
    </>
  );
}

function Toggle({ label, hint, on, set }: { label: string; hint: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <div className="toggle-row">
      <div>
        <div>{label}</div>
        <div className="muted small">{hint}</div>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => set(!on)} />
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
const QUIET_DEFAULT = '00:00-07:00';

/** Тихі години: '' — вимкнено, інакше 'ГГ:ХХ-ГГ:ХХ'. */
function Quiet({ value, disabled, set }: { value: string; disabled: boolean; set: (v: string) => void }) {
  const [from, to] = (value || QUIET_DEFAULT).split('-');
  const pick = (f: string, t: string) => {
    if (f !== t) set(`${f}-${t}`);
  };
  const options = (skip: string) =>
    [...new Set([...HOURS, from, to])].sort().map((h) => (
      <option key={h} value={h} disabled={h === skip}>
        {h}
      </option>
    ));
  return (
    <fieldset className="card plain" disabled={disabled}>
      <Toggle
        label="Тихі години"
        hint="вночі без сповіщень; якщо щось змінилось — один підсумок зранку"
        on={!!value}
        set={(v) => set(v ? QUIET_DEFAULT : '')}
      />
      {value && (
        <div className="quiet-range">
          <label className="field">
            <span>з</span>
            <select value={from} onChange={(e) => pick(e.target.value, to)}>
              {options(to)}
            </select>
          </label>
          <label className="field">
            <span>до</span>
            <select value={to} onChange={(e) => pick(from, e.target.value)}>
              {options(from)}
            </select>
          </label>
        </div>
      )}
    </fieldset>
  );
}
