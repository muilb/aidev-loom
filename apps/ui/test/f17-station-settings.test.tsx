// @vitest-environment jsdom
// Settings › Trạm: trạng thái nối, xác nhận dấu mới, ngắt (F12 R26, F17 R2b, R33; T-17-22) trong app thật với engine giả.
import { DEFAULT_BOARD_SETTINGS, type BoardSettings, type BoardStatus } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { FAKE_JOINED } from '../src/screens/board/fake-data.ts';
import { FAKE_FINGERPRINT } from '../src/screens/board/fake-store.ts';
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
  return { engine, station, sent, user: userEvent.setup() };
}
const joinedBoard: Partial<BoardSettings> = { address: ADDRESS, joined: FAKE_JOINED, cert: { pem: 'pem', fingerprint: OLD } };

describe('Settings › Trạm: đã nối', () => {
  it('AC-17-34: hiện địa chỉ, dấu, phiên bản; khoá máy không có trong dữ liệu màn nhận', async () => {
    const { engine } = await open({ board: joinedBoard });
    const card = await screen.findByRole('region', { name: 'Trạm nhóm' }, SLOW);
    for (const text of ['Đã nối', grouped(OLD), '0.1.0', 'An']) expect(await within(card).findByText(text)).toBeTruthy();
    expect(within(card).getByLabelText<HTMLInputElement>('Địa chỉ trạm').value).toBe(ADDRESS);
    expect(Object.keys((await engine.call('settings.get', {})).board ?? {}).sort()).toEqual(Object.keys(DEFAULT_BOARD_SETTINGS).sort());
  });

  it('AC-17-21: trạm đổi chứng chỉ → không có nút bỏ qua; xác nhận dấu mới thì nối lại, không hỏi mã mời', async () => {
    const { user, engine, station, sent } = await open({ board: joinedBoard, status: { connection: 'cert_changed' } });
    engine.handle('board.probe', () => ({ fingerprint: FAKE_FINGERPRINT, known: 'different' }));
    engine.handle('board.confirmCert', () => (station.setStatus({ connection: 'online' }), { ok: true }));
    expect((await screen.findByRole('alert', undefined, SLOW)).textContent).toMatch(/chứng chỉ khác/);
    const card = screen.getByRole('region', { name: 'Trạm nhóm' });
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['Hoàn tác', 'Lưu', 'Đọc dấu mới của trạm', 'Ngắt trạm']);
    await user.click(screen.getByRole('button', { name: 'Đọc dấu mới của trạm' }));
    const check = await screen.findByRole('group', { name: 'So dấu nhận dạng của trạm' });
    expect(within(check).getByText(grouped(FAKE_FINGERPRINT))).toBeTruthy();
    expect(within(check).getByText(grouped(OLD))).toBeTruthy();
    await user.click(within(check).getByRole('button', { name: 'Khớp, xác nhận dấu này' }));
    expect(await within(card).findByText('Đã nối')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sent('board.join')).toEqual([]);
  });

  it.each([
    ['app', /App cũ hơn trạm/],
    ['station', /Trạm cũ hơn app/],
  ] as const)('R33: lệch phiên bản, bên cũ là %s → nói rõ bên cần cập nhật', async (outdated, text) => {
    await open({ board: joinedBoard, status: { connection: 'version_mismatch', outdated } });
    expect(await screen.findByText(text, undefined, SLOW)).toBeTruthy();
  });

  it('hộp ngắt nói rõ phần bị xoá, số thay đổi chưa gửi và số thẻ đang giữ; không có gì thì không cảnh báo', async () => {
    const { user, engine, station } = await open({ board: joinedBoard, status: { unsent: 3 } });
    await user.click(await screen.findByRole('button', { name: 'Ngắt trạm' }, SLOW));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/đang giữ 1 thẻ "Đang làm"/)).toBeTruthy();
    expect(dialog.getByText(/bản sao bảng việc, việc đã nhận/)).toBeTruthy();
    expect(dialog.getByText(/Còn 3 thay đổi chưa gửi/)).toBeTruthy();
    await user.keyboard('{Escape}');
    engine.handle('board.get', () => ({ board: null, local: [], syncedAt: null }));
    act(() => station.setStatus({ unsent: 0 }));
    await user.click(screen.getByRole('button', { name: 'Ngắt trạm' }));
    await waitFor(() => expect(screen.queryByText(/đang giữ/)).toBeNull());
    expect(screen.queryByText(/chưa gửi, sẽ mất/)).toBeNull();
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
    expect(await screen.findByLabelText('Địa chỉ trạm', undefined, SLOW)).toBeTruthy();
    expect(sent('board.leave')).toEqual([{ confirmed: true }]);
  });
});
