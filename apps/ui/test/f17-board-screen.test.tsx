// @vitest-environment jsdom
// Khung màn Bảng việc (F17 §5; T-17-18) trong app thật với engine giả.
import { ApiFailure, apiError, type BoardStatus } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { FAKE_JOINED, fakeBoardStatus } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
// Màn nạp lười: nạp sẵn để lần mở đầu tiên không tính vào thời gian chờ của test.
import '../src/screens/board/index.tsx';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const SLOW = { timeout: 5000 };

beforeAll(installDomStubs);
afterEach(cleanup);

async function open({ status, projectId = WEB, lng = 'vi' }: { status?: Partial<BoardStatus>; projectId?: string; lng?: 'vi' | 'ja' } = {}) {
  const engine = createDevEngine();
  engine.handle('board.status', createFakeBoard({ status: status ?? {} }).handlers['board.status']);
  const base = defaultFakeSettings(lng);
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, selectedProjectId: projectId } });
  settings.setJoined(FAKE_JOINED);
  engine.handle('settings.get', settings.handlers['settings.get'] as never);
  await renderShellApp(lng, { engine });
  const user = userEvent.setup();
  await user.keyboard('{Control>}6{/Control}');
  return { engine, user };
}
/** Số thẻ ở từng cột, theo thứ tự cột. */
const counts = async () => {
  await screen.findByRole('heading', { level: 2, name: /^Backlog/ }, SLOW);
  return screen.getAllByRole('heading', { level: 2 }).map((h) => /\d+$/.exec(h.textContent)?.[0]).filter(Boolean);
};

describe('màn Bảng việc', () => {
  it('F17 R44, R47: "Dán bảng hoặc mở file" mở được cả khi mất kết nối; quay lại thì focus về nút menu (T-17-93)', async () => {
    const { user } = await open({ status: { connection: 'offline' } });
    await counts();
    await user.click(screen.getByRole('button', { name: 'Cách khác để thêm việc' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Dán bảng hoặc mở file' }));
    expect(await screen.findByRole('heading', { name: 'Dán bảng hoặc mở file' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: /^Backlog/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Quay lại bảng' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cách khác để thêm việc' }));
  });

  it('AC-17-35: Ctrl+6 mở bảng của project đang chọn; đổi project ở màn không đổi project đang chọn', async () => {
    const { engine, user } = await open();
    expect(await counts()).toEqual(['1', '1', '1', '1', '1']);
    expect(engine.calls.filter((c) => c.name === 'board.get').map((c) => c.input)).toEqual([{ projectId: WEB, opened: true }]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Project của màn này' }), API);
    expect(await screen.findByText('Project này chưa ghép với project nào trên trạm.')).toBeTruthy();
    // Thanh trạng thái theo bảng đang xem; sang màn khác thì lại là project đang chọn.
    const bar = within(screen.getByRole('contentinfo'));
    expect(bar.getByRole('button', { name: /^api · / })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Memory' }));
    expect(bar.getByRole('button', { name: /^web-shop · / })).toBeTruthy();
  });

  it('R24: đổi project trong màn, hoặc từ màn khác quay lại, thì báo engine vừa mở bảng đúng một lần; đọc lại thì không', async () => {
    const { engine, user } = await open();
    await counts();
    const reads = () => engine.calls.filter((c) => c.name === 'board.get').map((c) => c.input);
    const all: { projectId: string; opened: boolean }[] = [{ projectId: WEB, opened: true }];
    expect(reads()).toEqual(all);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Project của màn này' }), API);
    await screen.findByText('Project này chưa ghép với project nào trên trạm.');
    all.push({ projectId: API, opened: true });
    expect(reads()).toEqual(all);
    act(() => engine.emit('board', [{ type: 'changed', projectId: API, cardId: null }]));
    all.push({ projectId: API, opened: false });
    await waitFor(() => expect(reads()).toEqual(all));
    await user.click(screen.getByRole('button', { name: 'Memory' }));
    expect(reads()).toEqual(all);
    await user.keyboard('{Control>}6{/Control}');
    all.push({ projectId: API, opened: true });
    await waitFor(() => expect(reads()).toEqual(all));
  });

  it.each([
    ['vi', 'Mở Settings › Trạm', 'Trạm'],
    ['ja', '「設定 › ステーション」を開く', 'ステーション'],
  ] as const)('AC-17-35 (%s): chưa nối trạm → hướng dẫn nối, nút mở Settings › Trạm', async (lng, button, category) => {
    const { engine, user } = await open({ status: { connection: 'not_joined' }, lng });
    await user.click(await screen.findByRole('button', { name: button }, SLOW));
    expect(await screen.findByRole('heading', { level: 1, name: category }, SLOW)).toBeTruthy();
    expect(engine.calls.some((c) => c.name === 'board.get')).toBe(false);
  });

  it('vừa nối trạm xong → bảng hiện ra, không phải mở lại màn', async () => {
    const { engine } = await open({ status: { connection: 'not_joined' } });
    await screen.findByText('Nối app với trạm của nhóm', undefined, SLOW);
    act(() => engine.emit('board', [{ type: 'status', status: fakeBoardStatus() }]));
    expect(await counts()).toHaveLength(5);
  });

  it('chọn sprint và "Việc của tôi" lọc thẻ; Backlog luôn hiện theo sprint', async () => {
    const { user } = await open();
    await counts();
    const sprints = within(screen.getByRole('region', { name: 'Sprint' }));
    expect(sprints.getAllByRole('button').map((b) => b.textContent)).toEqual(['Sprint 3đang mở', 'Sprint 2', 'Tất cả', 'Đóng sprint…']);
    await user.click(sprints.getByRole('button', { name: 'Sprint 2' }));
    expect(await counts()).toEqual(['1', '0', '0', '0', '1']);
    await user.click(sprints.getByRole('button', { name: 'Tất cả' }));
    await user.click(screen.getByRole('checkbox', { name: 'Việc của tôi' }));
    expect(await counts()).toEqual(['0', '1', '1', '0', '2']);
  });

  it('mất kết nối và chưa có bản sao nào → nói rõ, không bảo là chưa ghép', async () => {
    await open({ status: { connection: 'offline' }, projectId: API });
    expect(await screen.findByText(/Chưa tải được bảng lần nào/, undefined, SLOW)).toBeTruthy();
  });

  it.each([
    ['vi', 'Máy này đã bị thu hồi. Nối lại bằng mã mời mới để xem bảng.', /Chưa tải được bảng lần nào/],
    ['ja', 'この PC のアクセス権は取り消されました。ボードを表示するには、新しい招待コードで再接続してください。', /まだ一度も/],
  ] as const)('máy bị thu hồi (%s), bảng không còn → ghi đúng lý do, không bảo là chưa tải lần nào', async (lng, text, never) => {
    await open({ status: { connection: 'revoked' }, projectId: API, lng });
    expect(await screen.findByText(text, undefined, SLOW)).toBeTruthy();
    expect(screen.queryByText(never)).toBeNull();
  });

  it('bảng dài hơn mức app đọc → nói rõ, không hiện mã lỗi', async () => {
    const { engine } = await open({ status: { connection: 'not_joined' } });
    engine.handle('board.get', () => {
      throw new ApiFailure(apiError('internal', 'fake', { reason: 'board_too_large' }));
    });
    act(() => engine.emit('board', [{ type: 'status', status: fakeBoardStatus() }]));
    expect((await screen.findByRole('alert', undefined, SLOW)).textContent).toMatch(/lớn hơn mức app đọc được/);
  });

  it('engine chưa có phần bảng việc → nói rõ bản này chưa có, không hiện mã lỗi', async () => {
    const engine = createDevEngine();
    engine.handle('board.status', () => {
      throw new ApiFailure(apiError('unsupported', 'fake', { reason: 'not_implemented' }));
    });
    await renderShellApp('vi', { engine });
    await userEvent.setup().keyboard('{Control>}6{/Control}');
    expect((await screen.findByRole('alert', undefined, SLOW)).textContent).toMatch(/Bản app này chưa có phần nối trạm/);
    expect(engine.calls.some((c) => c.name === 'board.get')).toBe(false);
  });
});
