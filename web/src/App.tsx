import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { type Config, loadConfig, saveConfig } from './api/client';
import { BOOT_KEY, ConfigContext } from './api/hooks';
import { BellIcon, BoltIcon, HistoryIcon } from './components/Icons';
import { ToastHost } from './components/Toast';
import { HistoryScreen } from './features/history/HistoryScreen';
import { NowScreen } from './features/now/NowScreen';
import { SettingsScreen } from './features/settings/SettingsScreen';
import { SetupScreen } from './features/setup/SetupScreen';

export type Tab = 'now' | 'history' | 'settings';

const TABS: { id: Tab; label: string; Icon: () => React.JSX.Element }[] = [
  { id: 'now', label: 'Графік', Icon: BoltIcon },
  { id: 'history', label: 'Історія', Icon: HistoryIcon },
  { id: 'settings', label: 'Сповіщення', Icon: BellIcon }
];
const TAB_IDS = TABS.map((t) => t.id) as string[];

/** Вкладка з посилання (?open=now — з пуша); параметр прибираємо з адреси. */
function tabFromUrl(): Tab | null {
  const url = new URL(location.href);
  const open = url.searchParams.get('open');
  if (!open) return null;
  url.searchParams.delete('open');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return TAB_IDS.includes(open) ? (open as Tab) : null;
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 30_000 } }
});

export default function App() {
  const [cfg, setCfg] = useState<Config | null>(() => loadConfig());
  if (!cfg) return <SetupScreen onDone={setCfg} />;
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigContext.Provider
        value={{
          cfg,
          logout: () => {
            saveConfig(null);
            queryClient.clear();
            setCfg(null);
          }
        }}
      >
        <Main />
      </ConfigContext.Provider>
    </QueryClientProvider>
  );
}

function Main() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>(() => tabFromUrl() ?? 'now');
  const go = (t: Tab) => {
    setTab(t);
    window.scrollTo(0, 0);
  };

  // повідомлення від service worker: тап по сповіщенню або новий пуш — оновити графік
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'open' && TAB_IDS.includes(e.data.tab)) go(e.data.tab);
      if (e.data?.type === 'open' || e.data?.type === 'push') void qc.invalidateQueries({ queryKey: BOOT_KEY });
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, [qc]);

  return (
    <>
      <main className="content">
        {tab === 'now' && <NowScreen />}
        {tab === 'history' && <HistoryScreen />}
        {tab === 'settings' && <SettingsScreen />}
      </main>
      <ToastHost />
      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => go(t.id)}>
            <span className="tab-icon">
              <t.Icon />
            </span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </>
  );
}
