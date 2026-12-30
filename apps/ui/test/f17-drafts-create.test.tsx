// @vitest-environment jsdom
// Thanh tạo thẻ của màn thẻ nháp (F17 R44, R45; T-17-88) với engine giả.
import type { BoardStatus, BoardTopicEvent, DraftSource } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import type { DraftCards } from '../src/screens/board/drafts/draft-send-model.ts';
import { DraftCreateBar } from '../src/screens/board/drafts/DraftCreateBar.tsx';
import { DraftCreated } from '../src/screens/board/drafts/DraftCreated.tsx';
import { StationFix } from '../src/screens/board/drafts/StationFix.tsx';
import { defaultFakeBoard, fakeId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { renderWithEngine } from '../src/screens/sessions/test-utils.tsx';
import { ShellContext, type ShellApi } from '../src/shell/context.tsx';

afterEach(cleanup);
const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const source: DraftSource = { kind: 'chat', sessionId: fakeId('T', 1), stepRunId: fakeId('T', 2), turn: 1 };
const cards = (...titles: string[]): DraftCards =>
  titles.map((title, index) => ({ index, draft: { title, request: 'Làm theo mô tả.', criteria: ['Test đạt'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId: null } }));

interface Options {
  projectId?: string;
  blocked?: string;
  status?: Partial<BoardStatus>;
  onEvent?(e: BoardTopicEvent, fake: ReturnType<typeof createFakeBoard>): void;
}
function mount(list: DraftCards, { projectId = WEB, blocked, status, onEvent }: Options = {}) {
  const board = defaultFakeBoard();
  const engine = createFakeEngine();
  const fake: ReturnType<typeof createFakeBoard> = createFakeBoard({
    boards: { [WEB]: board }, ...(status && { status }),
    emit: (events) => {
      engine.emit('board', events);
      events.forEach((e) => onEvent?.(e, fake));
    },
  });
  for (const [name, handler] of Object.entries(fake.handlers)) engine.handle(name as 'board.get', handler as never);
  const navigate = vi.fn();
  const shell = { windowKind: 'main', windowProjectId: null, navigate } as unknown as ShellApi;
  const ui = (c: DraftCards) => (
    <ShellContext.Provider value={shell}>
      <DraftCreateBar projectId={projectId} source={source} cards={c} blocked={blocked ?? null} back={null} fixButton={(fix) => <StationFix fix={fix} projectId={projectId} />} />
    </ShellContext.Provider>
  );
  const view = renderWithEngine(ui(list), { engine });
  const sent = () => engine.calls.filter((c) => c.name === 'board.drafts.create').map((c) => c.input as { cards: DraftCards });
  const titles = () => board.cards.map((c) => c.card.title);
  return { board, engine, fake, navigate, sent, titles, show: (c: DraftCards) => view.rerender(ui(c)), user: userEvent.setup({ delay: null }) };
}
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });
const enabled = async (name: string) => {
  await waitFor(async () => expect((await button(name)).disabled).toBe(false));
  return button(name);
};
const area = (text: string) => waitFor(() => expect(screen.getByRole('region', { name: 'Đưa thẻ nháp vào Backlog' }).textContent).toContain(text), { timeout: 5000 });

describe('F17 R45: tạo và tạo tiếp', () => {
  it('AC-17-56: đứt nối ở giữa → "Đã tạo 1/3 thẻ.", nối lại rồi "Tạo tiếp 2 thẻ" → đủ ba thẻ, không lặp', async () => {
    let cut = false;
    const env = mount(cards('Một', 'Hai', 'Ba'), {
      onEvent: (e, fake) => {
        if (e.type !== 'drafts' || cut) return;
        cut = true;
        fake.setStatus({ connection: 'offline' });
      },
    });
    await env.user.click(await enabled('Đưa 3 thẻ vào Backlog'));
    await area('Đã tạo 1/3 thẻ.');
    expect((await button('Tạo tiếp 2 thẻ')).disabled).toBe(true);
    act(() => env.fake.setStatus({ connection: 'online' }));
    await env.user.click(await enabled('Tạo tiếp 2 thẻ'));
    await area('Đã tạo 3 thẻ.');
    expect(env.titles().slice(-3)).toEqual(['Một', 'Hai', 'Ba']);
    expect(screen.queryByRole('button', { name: /^(Đưa|Tạo tiếp)/ })).toBeNull();
  });

  it('trùng tiêu đề → dừng và nêu thẻ trùng; "Vẫn tạo" chỉ cho phép đúng thẻ đó', async () => {
    const env = mount(cards('Một', 'Xuất CSV', 'Đổi màu nút'));
    await env.user.click(await enabled('Đưa 3 thẻ vào Backlog'));
    await area('Bảng đã có thẻ cùng tiêu đề "Xuất CSV"');
    await area('WS-14 Xuất CSV · Backlog');
    await env.user.click(await enabled('Vẫn tạo và đi tiếp'));
    await area('Bảng đã có thẻ cùng tiêu đề "Đổi màu nút"');
    expect(env.sent().map((s) => s.cards.map((c) => c.allowSameTitle === true))).toEqual([[false, false, false], [false, true, false]]);
    expect(env.titles().filter((t) => t === 'Xuất CSV')).toHaveLength(2);
  });

  it('màn thẻ nháp tự bỏ chọn thẻ trùng → nói thẻ nào và làm sao để vẫn tạo; các thẻ khác tạo tiếp được', async () => {
    const all = cards('Một', 'Xuất CSV', 'Ba');
    const env = mount(all);
    await env.user.click(await enabled('Đưa 3 thẻ vào Backlog'));
    await area('Đã tạo 1/3 thẻ.');
    env.show(all.filter((c) => c.index === 2));
    await area('Thẻ nháp thứ 2 đã được bỏ chọn');
    expect(screen.queryByRole('button', { name: 'Vẫn tạo và đi tiếp' })).toBeNull();
    await env.user.click(await enabled('Tạo tiếp 1 thẻ'));
    await area('Đã tạo 2 thẻ.');
  });

  it('trạm từ chối một thẻ vì lý do khác → nói số và tiêu đề của thẻ đó', async () => {
    const env = mount(cards('Một', 'Hai', 'Ba'));
    env.engine.handle('board.drafts.get', () => ({
      send: { state: 'stopped', reason: 'other', items: [{ index: 0, step: 'created', cardId: fakeId('C', 21), number: 21 }, { index: 1, step: 'sent' }, { index: 2, step: 'waiting' }] },
    }));
    act(() => env.engine.emit('board', [{ type: 'drafts', projectId: WEB, source }]));
    await area('Đã tạo 1/3 thẻ. Dừng ở thẻ nháp thứ 2, "Hai".');
  });

  it('nhãn thẻ đã tạo mang mã của project trên trạm', async () => {
    const env = mount(cards('Một'));
    cleanup();
    renderWithEngine(<DraftCreated projectId={WEB} item={{ index: 0, step: 'created', cardId: fakeId('C', 21), number: 21 }} />, { engine: env.engine });
    expect(await screen.findByText('Đã tạo WS-21')).toBeTruthy();
  });
});

describe('F17 R44, AC-17-57: chưa tạo được thì nút tắt kèm lý do', () => {
  const reasonOf = async () => {
    const b = await button('Đưa 1 thẻ vào Backlog');
    await waitFor(() => expect(b.getAttribute('aria-describedby')).not.toBeNull());
    expect(b.disabled).toBe(true);
    return document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent;
  };
  it.each([
    [{ connection: 'not_joined' }, 'Máy này chưa nối trạm.'],
    [{ connection: 'offline' }, 'Đang mất kết nối tới trạm.'],
    [{ connection: 'version_mismatch', outdated: 'app' }, 'cần cập nhật app trên máy này'],
  ] as const)('%o', async (status, text) => {
    mount(cards('Một'), { status });
    expect(await reasonOf()).toContain(text);
    expect((await button('Chép ra Markdown')).disabled).toBe(false);
  });

  it('chưa ghép project → có nút mở Projects', async () => {
    const env = mount(cards('Một'), { projectId: API });
    expect(await reasonOf()).toContain('chưa ghép');
    await env.user.click(await button('Mở Projects › Tổng quan'));
    expect(env.navigate).toHaveBeenCalledWith('projects', API);
  });

  it('thẻ còn lỗi → lý do do màn thẻ nháp đưa vào', async () => {
    mount(cards('Một'), { blocked: '1 thẻ đang chọn còn lỗi.' });
    expect(await reasonOf()).toContain('1 thẻ đang chọn còn lỗi.');
  });
});
