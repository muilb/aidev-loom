// Dựng màn F12 (Projects / Settings) trong khung thật (App → PersistedShell) với engine giả: vị trí ban đầu gieo
// vào `settings.ui` (khung khôi phục bố cục lúc mở), khung lưu lại `ui.*` khi điều hướng.
import type { AppSettings } from '@aidev/contracts';
import { configure, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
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
export async function renderInShell(handlers: FakeHandlers, lng: 'vi' | 'ja' = 'vi', windowMode: ComponentProps<typeof App>['windowMode'] = { kind: 'main' }) {
  installDomStubs();
  // Nạp sẵn chunk lười của màn F12 (registry dùng `lazy()`): lần nạp đầu dưới tải nặng có thể vượt 1 s của `findBy*`.
  await Promise.all([import('../src/screens/projects/index.tsx'), import('../src/screens/settings/index.tsx'), import('../src/screens/sessions/index.tsx')]);
  const engine = createFakeEngine({ handlers });
  const i18n = createI18n(lng);
  const queryClient = createQueryClient();
  render(<App engine={engine} i18n={i18n} queryClient={queryClient} windowMode={windowMode} />);
  await screen.findByRole('navigation');
  return { engine, i18n, queryClient };
}

const editButton = (name: string) => screen.findByRole('button', { name: (n) => n === `Sửa ${name}` || n === `${name}を編集` }, { timeout: 5000 });

/** Hàng của một vai trò trong bảng ở Settings › Agent (T-12-54). */
export const roleRow = async (name: string) => (await editButton(name)).closest('tr') as HTMLElement;

/** Khung sửa của một vai trò; chưa mở thì bấm "Sửa" ở hàng của nó. */
export async function openRole(name: string) {
  const button = await editButton(name);
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
  return screen.findByRole('group', { name });
}
