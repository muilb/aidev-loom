// @vitest-environment jsdom
// Nhờ AI gợi ý sprint (F17 R49, AC-17-61; T-17-90), trong app thật với engine giả: mở chat, đọc gợi ý, nhận điều kiện xong, đổ vào kế hoạch.
import { type ApiInput, type BoardPlan, suggestMessage, splitDraftMessage } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSession } from '../src/screens/sessions/fake/sessions.ts';
import { fakeId as entryId, registerFakeTranscript } from '../src/screens/sessions/fake/transcript.ts';
import '../src/screens/sessions/SessionsBody.tsx';
import { installFakeLayout } from '../src/screens/sessions/test-utils.tsx';
import { openBoard } from './f17-board-helpers.tsx';
import { boardWith, button, codes, field, id, right, WEB, type Cards } from './f17-plan-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(() => (installDomStubs(), installFakeLayout()));
beforeEach(() => void vi.spyOn(console, 'error'));
afterEach(() => (cleanup(), vi.restoreAllMocks()));

const SUGGESTION = {
  goal: 'Kế toán tự xuất được dữ liệu',
  cards: [{ number: 22, reason: 'Phải có trước' }, { number: 999, reason: 'bịa' }, { number: 21, reason: 'Dùng phần của thẻ trước' }, { number: 12, reason: 'đã đi tiếp' }],
  split: [{ number: 23, reason: 'Tách phần nhập và phần xuất' }],
  criteria: [{ number: 21, add: ['File mở được bằng Excel', 'cũ'] }],
  assignee: 'Bình',
};
const reply = (s: object) => `Tôi đề xuất như sau.\n\n\`\`\`aidev-sprint\n${JSON.stringify(s)}\n\`\`\``;
const CARDS: Cards = [[21, { criteria: ['cũ'] }], [22], [23]];

/** App có một chat đã trả lời; `ask` = đi từ nút ở màn Lập sprint. */
async function setup(texts: string[] = [reply(SUGGESTION)], first = suggestMessage({ text: '', backlog: [], projectKey: 'WS' }).text) {
  const board = boardWith(CARDS);
  const env = await openBoard({ board });
  const chat = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input', projectId: WEB });
  const at = { stepRunId: entryId(1, '01R'), ts: 1 };
  const items = texts.flatMap((text, i) => [{ turn: i + 1, item: { type: 'user', text: i === 0 ? first : 'sửa lại' } }, { turn: i + 1, item: { type: 'text', text } }]);
  registerFakeTranscript(env.engine, new Map([[chat.id, items.map((e, i) => ({ ...at, ...e, id: entryId(i + 1) }) as never)]]));
  const created: ApiInput<'session.create'>[] = [];
  env.engine.handle('session.create', (input) => (created.push(input), { session: chat }));
  env.engine.handle('session.get', () => chat);
  const stored = async () => ((await env.engine.call('board.plan.get', { projectId: WEB })).current as BoardPlan | null)?.plan;
  return {
    ...env, board, created, stored,
    openPlan: async () => {
      await env.user.click(button('Lập sprint'));
      await waitFor(() => expect(document.querySelector('.bd-plan-cols')).toBeTruthy(), { timeout: 5000 });
    },
    ask: async (wish = '') => {
      await env.user.click(button('Nhờ AI gợi ý'));
      const dialog = within(await screen.findByRole('dialog'));
      if (wish) fireEvent.change(dialog.getByLabelText('Bạn muốn sprint này đạt được gì?'), { target: { value: wish } });
      await env.user.click(dialog.getByRole('button', { name: 'Mở chat' }));
    },
    card: () => screen.findByRole('region', { name: 'Gợi ý sprint' }, { timeout: 5000 }),
  };
}

describe('gợi ý sprint', () => {
  it('AC-17-61: mở chat kèm Backlog → chỉ nhận thẻ ở Backlog, nói rõ thẻ bị bỏ; bấm nhận → kế hoạch đổi, trạm chưa nhận gì, không gán ai', async () => {
    const t = await setup();
    await t.openPlan();
    await t.ask('Xuất dữ liệu');
    const list = within(await t.card());
    expect(t.created).toMatchObject([{ workflowId: 'chat', projectId: WEB, title: 'Gợi ý sprint WS' }]);
    const sent = splitDraftMessage(t.created[0]?.request ?? '');
    expect([sent?.kind, sent?.text]).toEqual(['sprint-suggestion', 'Xuất dữ liệu']);
    expect(sent?.attachment).toMatch(/WS-21[\s\S]*WS-22[\s\S]*WS-23/);
    expect(sent?.attachment).not.toContain('WS-12 ');

    const order = list.getByRole('heading', { name: 'Nên làm, theo thứ tự (2)' }).parentElement as HTMLElement;
    expect([...order.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['WS-22 Thẻ 22Phải có trước', 'WS-21 Thẻ 21Dùng phần của thẻ trước']);
    expect(list.getByText('Bỏ qua WS-999: không có trên bảng.')).toBeTruthy();
    expect(list.getByText('Bỏ qua WS-12: không ở Backlog.')).toBeTruthy();
    expect(list.getByText('Tách phần nhập và phần xuất')).toBeTruthy();
    expect(screen.getByText('Tôi đề xuất như sau.')).toBeTruthy();
    expect(document.querySelector('.ch')?.textContent).not.toMatch(/"goal":"Kế|Bình/);

    // Kế hoạch chưa có gì nên không hỏi.
    await t.user.click(list.getByRole('button', { name: 'Đưa 2 thẻ vào kế hoạch' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await list.findByText('Kế hoạch đang đúng theo gợi ý này. Nhóm chưa thấy kế hoạch.');
    await waitFor(async () => expect((await t.stored())?.items.map((i) => [i.cardId, i.assigneeId])).toEqual([[id(22), null], [id(21), null]]), { timeout: 3000 });
    const names = new Set<string>(t.engine.calls.map((c) => c.name));
    expect((['board.card.save', 'board.card.move', 'board.sprint.open', 'board.plan.send'] as const).filter((n) => names.has(n))).toEqual([]);

    // Màn Bảng việc đang ở bảng, không ở màn Lập sprint: nút trong chat mở đúng màn đó.
    await t.user.keyboard('{Control>}6{/Control}');
    await t.user.click(button('Quay lại bảng'));
    await t.user.keyboard('{Control>}1{/Control}');
    await t.user.click(within(await t.card()).getByRole('button', { name: 'Lập sprint' }));
    await waitFor(() => expect(codes(right())).toEqual(['WS-22', 'WS-21']), { timeout: 5000 });
    expect(field('Mục tiêu').value).toBe(SUGGESTION.goal);
  }, 20_000);

  it('kế hoạch đang soạn dở → hỏi trước khi thay; chọn giữ thì kế hoạch còn nguyên; đồng ý thì nói rõ số thẻ sẽ ra', async () => {
    const t = await setup();
    await t.engine.call('board.plan.save', { projectId: WEB, planRev: 0, plan: { sprint: { name: 'S', goal: 'cũ', startsOn: null, endsOn: null }, items: [23, 21].map((n) => ({ cardId: id(n), rev: 1, assigneeId: null, size: 'M' })) } });
    await t.openPlan();
    await t.ask();
    const list = within(await t.card());
    await t.user.click(await list.findByRole('button', { name: 'Đưa 2 thẻ vào kế hoạch' }));
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Thay kế hoạch đang soạn?' }));
    expect(dialog.getByText(/1 thẻ không có trong gợi ý sẽ ra khỏi kế hoạch/)).toBeTruthy();
    await t.user.click(dialog.getByRole('button', { name: 'Giữ lại' }));
    expect((await t.stored())?.sprint.goal).toBe('cũ');
    await t.user.click(list.getByRole('button', { name: 'Đưa 2 thẻ vào kế hoạch' }));
    await t.user.click(await screen.findByRole('button', { name: 'Thay kế hoạch' }));
    await waitFor(async () => expect((await t.stored())?.items.map((i) => [i.cardId, i.size])).toEqual([[id(22), 'S'], [id(21), 'M']]), { timeout: 3000 });
    expect((await t.stored())?.sprint).toMatchObject({ name: 'S', goal: SUGGESTION.goal });
  }, 20_000);

  it('điều kiện xong: hiện cạnh chữ đang có, nhận từng thẻ → lưu vào thẻ; thẻ đã ở trong kế hoạch không thành "vừa đổi"', async () => {
    const t = await setup();
    await t.openPlan();
    await t.ask();
    const list = within(await t.card());
    await t.user.click(await list.findByRole('button', { name: 'Đưa 2 thẻ vào kế hoạch' }));
    const part = list.getByRole('heading', { name: 'Điều kiện xong nên thêm' }).parentElement as HTMLElement;
    expect([...part.querySelectorAll('.bd-suggest-criteria li')].map((li) => li.textContent)).toEqual(['cũ', 'File mở được bằng Excel đề xuất']);
    await t.user.click(within(part).getByRole('button', { name: 'Thêm 1 điều kiện vào WS-21' }));
    await list.findByText('Đã thêm 1 điều kiện vào WS-21.');
    expect(document.activeElement?.textContent).toBe('Điều kiện xong nên thêm');
    const saved = t.sent('board.card.save') as ApiInput<'board.card.save'>[];
    expect(saved).toMatchObject([{ cardId: id(21), expectedRev: 1, draft: { title: 'Thẻ 21', criteria: ['cũ', 'File mở được bằng Excel'] }, suggested: ['File mở được bằng Excel'] }]);
    await waitFor(async () => expect((await t.stored())?.items.find((i) => i.cardId === id(21))?.rev).toBe(2), { timeout: 3000 });
  }, 20_000);

  it('khối cũ chỉ để xem; khối hỏng nói sai ở đâu và giữ chữ gốc; chat thường không đọc khối', async () => {
    const t = await setup([reply(SUGGESTION), reply({ ...SUGGESTION, cards: [] })]);
    await t.openPlan();
    await t.ask();
    const list = within(await t.card());
    await list.findByText('Chat này đã có gợi ý mới hơn ở dưới.');
    expect(list.queryByRole('button', { name: /vào kế hoạch$/ })).toBeNull();
    expect(list.getByRole<HTMLButtonElement>('button', { name: 'Thêm 1 điều kiện vào WS-21' }).disabled).toBe(true);
    expect(screen.getByText('Sai ở cards.')).toBeTruthy();
    expect(document.body.textContent).toContain('"goal"');
    cleanup();
    const plain = await setup(undefined, 'chào');
    await plain.openPlan();
    await plain.ask();
    await screen.findByText('Tôi đề xuất như sau.');
    expect(screen.queryByRole('region', { name: 'Gợi ý sprint' })).toBeNull();
  }, 30_000);

  it('không tạo được chat → hộp còn nguyên chữ đã gõ, kèm mã lỗi; bấm lại được', async () => {
    const t = await setup();
    t.engine.handle('session.create', () => { throw new Error('hỏng'); });
    await t.openPlan();
    await t.ask('mục tiêu X');
    const dialog = within(screen.getByRole('dialog'));
    expect((await dialog.findByRole('alert')).textContent).toContain('Không mở được chat (');
    expect(dialog.getByLabelText<HTMLTextAreaElement>('Bạn muốn sprint này đạt được gì?').value).toBe('mục tiêu X');
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Mở chat' }).disabled).toBe(false);
  }, 20_000);
});
