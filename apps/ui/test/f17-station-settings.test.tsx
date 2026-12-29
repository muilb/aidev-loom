// @vitest-environment jsdom
// Settings › Trạm: trạng thái nối, ngắt (F12 R26, F17 R33; T-17-22) trong app thật với engine giả.
import { DEFAULT_BOARD_SETTINGS, type BoardSettings, type BoardStatus } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { FAKE_JOINED } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const SLOW = { timeout: 5000 };
const ADDRESS = 'https://tram.test:8443';
const OLD = 'cd34'.repeat(16);
const grouped = (f: string) => f.replace(/.{4}(?=.)/g, '$& ');

beforeAll(installDomStubs);
afterEach(cleanup);

async function open({ board = {}, status = {}, lng = 'vi' }: { board?: Partial<BoardSettings>; status?: Partial<BoardStatus>; lng?: 'vi' | 'ja' } = {}) {
  const engine = createDevEngine();
  const base = defaultFakeSettings(lng);
  const settings = createFakeSettings({
    ...base,
    board: { ...DEFAULT_BOARD_SETTINGS, ...board },
    ui: { ...base.ui, lastScreen: 'settings', settings: { category: 'station' } },
  });
  const station = createFakeBoard({ status, emit: (e) => engine.emit('board', e), onJoined: settings.setJoined });
  for (const [name, handler] of Object.entries({ ...settings.handlers, ...station.handlers })) engine.handle(name as never, handler as never);
  await renderShellApp(lng, { engine });
  const sent = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { engine, sent, user: userEvent.setup() };
}
const joinedBoard: Partial<BoardSettings> = { address: ADDRESS, joined: FAKE_JOINED, cert: { pem: 'pem', fingerprint: OLD } };

describe('Settings › Trạm: đã nối', () => {
  it('AC-17-34: hiện địa chỉ, dấu, phiên bản; khoá máy không có trong dữ liệu màn nhận', async () => {
    const { engine } = await open({ board: joinedBoard });
    const card = await screen.findByRole('region', { name: 'Trạm nhóm' }, SLOW);
    for (const text of ['Đã nối', ADDRESS, grouped(OLD), '0.1.0', 'An']) expect(await within(card).findByText(text)).toBeTruthy();
    expect(Object.keys((await engine.call('settings.get', {})).board ?? {}).sort()).toEqual(Object.keys(DEFAULT_BOARD_SETTINGS).sort());
  });

  it.each([
    ['app', /App cũ hơn trạm/],
    ['station', /Trạm cũ hơn app/],
  ] as const)('R33: lệch phiên bản, bên cũ là %s → nói rõ bên cần cập nhật', async (outdated, text) => {
    await open({ board: joinedBoard, status: { connection: 'version_mismatch', outdated } });
    expect(await screen.findByText(text, undefined, SLOW)).toBeTruthy();
  });

  it('ngắt qua hộp hỏi: Esc thì giữ nguyên; đồng ý thì về phần nối', async () => {
    const { user, sent } = await open({ board: joinedBoard });
    const leave = await screen.findByRole('button', { name: 'Ngắt trạm' }, SLOW);
    await user.click(leave);
    expect(await screen.findByRole('dialog', { name: 'Ngắt khỏi Trạm nhóm?' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(leave));
    expect(sent('board.leave')).toEqual([]);
    await user.click(leave);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ngắt trạm' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Trạm nhóm' })).toBeNull());
    expect(sent('board.leave')).toEqual([{ confirmed: true }]);
  });
});
