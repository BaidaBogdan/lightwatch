import { useState } from 'react';
import { call, type Config, saveConfig } from '../../api/client';

export function SetupScreen({ onDone }: { onDone: (c: Config) => void }) {
  const [apiUrl, setApiUrl] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function connect() {
    setError('');
    const hint = urlHint(apiUrl.trim());
    if (hint) return setError(hint);
    setBusy(true);
    try {
      const cfg = { apiUrl: apiUrl.trim(), token: token.trim() };
      await call(cfg, 'bootstrap');
      saveConfig(cfg);
      onDone(cfg);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setup">
      <h1>💡 Світло</h1>
      <p className="muted center small">Графік відключень і сповіщення для однієї адреси</p>
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          void connect();
        }}
      >
        <label className="field">
          <span>URL Apps Script (…/exec)</span>
          <input
            value={apiUrl}
            onChange={(e) => setApiUrl(e.target.value)}
            placeholder="https://script.google.com/macros/s/…/exec"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            required
          />
        </label>
        <label className="field">
          <span>Токен</span>
          <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoCapitalize="off" autoCorrect="off" required />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>
          {busy ? 'Підключаюсь…' : 'Підключитись'}
        </button>
      </form>
    </div>
  );
}

/** Типові помилки з URL: бібліотека, тестове розгортання, сторінка редактора. */
export function urlHint(url: string): string {
  if (/\/macros\/library\//.test(url)) {
    return 'Це URL бібліотеки, а потрібен вебзастосунок. В Apps Script: Розгорнути → Керувати розгортаннями → тип «Вебзастосунок» → скопіюй URL, що закінчується на /exec.';
  }
  if (/script\.google\.com\/(home|d\/)/.test(url)) {
    return 'Це посилання на редактор скрипта. Потрібен URL вебзастосунку: Розгорнути → Керувати розгортаннями → URL, що закінчується на /exec.';
  }
  if (/\/dev\/?$/.test(url)) return 'Це тестове розгортання (/dev) — воно не працює з апкою. Візьми URL, що закінчується на /exec.';
  if (/script\.google\.com/.test(url) && !/\/exec\/?$/.test(url)) return 'URL вебзастосунку має закінчуватись на /exec.';
  return '';
}
