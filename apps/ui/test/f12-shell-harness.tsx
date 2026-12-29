// Dựng màn F12 (Projects / Settings) trong khung thật (App → PersistedShell) với engine giả: vị trí ban đầu gieo
// vào `settings.ui` (khung khôi phục bố cục lúc mở), khung lưu lại `ui.*` khi điều hướng.
import type { AppSettings } from '@aidev/contracts';
import { configure, render, screen } from '@testing-library/react';
import { App } from '../src/app/App.tsx';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs } from './shell/helpers.tsx';

// Dựng cả App (khung + engine giả) nặng hơn render một màn: `findBy*` chờ tới 3 s thay vì 1 s khi máy tải nặng.
configure({ asyncUtilTimeout: 3000 });

type UiSeed = Partial<Pick<AppSettings['ui'], 'lastScreen' | 'selectedProjectId' | 'projects' | 'settings' | 'workflows'>>;

/** Cài đặt giả với `ui.*` gieo sẵn (màn mở lúc khởi động, project / tab, danh mục Settings). */
export function seededSettings(ui: UiSeed, language: 'vi' | 'ja' = 'vi') {
  const base = defaultFakeSettings(language);
  return createFakeSettings({ ...base, ui: { ...base.ui, ...ui } });
}

/** Dựng App với engine giả; chờ thanh icon hiện. `handlers` phải gồm `settings.get` / `settings.update`. */
export async function renderInShell(handlers: FakeHandlers, lng: 'vi' | 'ja' = 'vi') {
  installDomStubs();
  // Nạp sẵn chunk lười của màn F12 (registry dùng `lazy()`): lần nạp đầu dưới tải nặng có thể vượt 1 s của `findBy*`.
  await Promise.all([import('../src/screens/projects/index.tsx'), import('../src/screens/settings/index.tsx'), import('../src/screens/sessions/index.tsx')]);
  const engine = createFakeEngine({ handlers });
  const i18n = createI18n(lng);
  const queryClient = createQueryClient();
  render(<App engine={engine} i18n={i18n} queryClient={queryClient} windowMode={{ kind: 'main' }} />);
  await screen.findByRole('navigation');
  return { engine, i18n, queryClient };
}
