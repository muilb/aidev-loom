// @vitest-environment jsdom
// T-16-74: máy mất mạng thì app vẫn đọc và ghi được, vì engine chạy trên máy (app thật, engine giả).
import { DEFAULT_BOARD_SETTINGS } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import '../src/screens/board/index.tsx';
import '../src/screens/sessions/index.tsx';
import { installFakeLayout } from '../src/screens/sessions/test-utils.tsx';
import '../src/screens/settings/index.tsx';
import { WEB } from './f17-board-helpers.tsx';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const network = (on: boolean) => act(async () => void window.dispatchEvent(new Event(on ? 'online' : 'offline')));
const wait = { timeout: 5000 };

// Thư viện chỉ nghe `online` / `offline` khi có màn đang mở, nên báo mất mạng thẳng cho nó trước lúc dựng app.
beforeEach(() => (installFakeLayout(8000), installDomStubs(), onlineManager.setOnline(false)));
afterEach(() => (cleanup(), onlineManager.setOnline(true)));

async function open() {
  const engine = createDevEngine();
  await engine.call('settings.update', { ui: { selectedProjectId: WEB } });
  const settings = await engine.call('settings.get', {});
  engine.handle('settings.get', () => ({ ...settings, board: { ...DEFAULT_BOARD_SETTINGS, ...settings.board } }));
  await renderShellApp('vi', { engine });
  return { engine, user: userEvent.setup({ delay: null }) };
}

it('T-16-74: mở app lúc mất mạng: Sessions, Bảng việc và Settings vẫn đọc được', async () => {
  const { user } = await open();
  await user.click(await screen.findByRole('treeitem', { name: /Thêm validate email/ }, wait));
  expect(await screen.findByRole('heading', { name: /Thêm validate email/ }, wait)).toBeTruthy();
  await user.keyboard('{Control>}6{/Control}');
  expect(await screen.findByText('Xuất CSV', undefined, wait)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  expect(await screen.findByRole('heading', { name: 'Chung' }, wait)).toBeTruthy();
  expect(await screen.findByRole('radio', { name: '日本語' }, wait)).toBeTruthy();
}, 15_000);

it('T-16-74: lệnh ghi lúc mất mạng chạy ngay, đúng một lần; mạng đổi qua lại không đọc hay ghi lại', async () => {
  const { engine, user } = await open();
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  const before = engine.calls.length;
  await user.click(await screen.findByRole('radio', { name: '日本語' }, wait));
  expect(await screen.findByRole('heading', { name: '一般' }, wait)).toBeTruthy();
  const writes = () => engine.calls.slice(before).filter((c) => c.name === 'settings.update' && JSON.stringify(c.input).includes('"ja"')).length;
  await waitFor(() => expect(writes()).toBe(1));
  await act(async () => void (await new Promise((r) => setTimeout(r, 300)))); // chờ các lần lưu bố cục xong
  const calls = engine.calls.length;
  for (const on of [true, false, true, false, true]) await network(on);
  await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
  expect([writes(), engine.calls.slice(calls).map((c) => c.name)]).toEqual([1, []]);
});
