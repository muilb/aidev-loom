// @vitest-environment jsdom
// Khối thẻ nháp trong câu trả lời (F04 R11, F17 R43; T-17-87).
import { DRAFT_FENCE, draftMessage, splitDraftMessage, type TranscriptEntry } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { DraftActionsContext, type OpenedDrafts } from '../../board/drafts/draft-actions.ts';
import { draftBlocks, draftReader } from '../../board/drafts/draft-reader.tsx';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { ConversationTab } from '../transcript/ConversationTab.tsx';
import { buildRows } from '../transcript/model.ts';
import { askedWith, replyText, type ReplyReader, ReplyReadersContext, withReplyBlocks, writingBlock } from '../transcript/reply-blocks.ts';
import { SafeMarkdown } from '../transcript/SafeMarkdown.tsx';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const PROJECT = '01J00000000000000000000PRJ';
const session = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId: PROJECT };
const card = (title: string, more: object = {}) => ({ title, request: 'r', criteria: ['c'], size: 'S', sizeReason: 'nhỏ', workflow: 'implement', after: [], from: 'chat', ...more });
const block = (cards: object[]) => `Đây là danh sách.\n\n\`\`\`${DRAFT_FENCE}\n${JSON.stringify({ cards })}\n\`\`\``;
const ask = draftMessage({ text: 'chia việc', workflows: [], openCards: [], projectKey: 'WS' }).text;
/** Tin có phần kèm loại khác. */
const askOther = ask.replace('draft-cards', 'sprint-suggestion');

/** Mỗi phần tử: tin người dùng và các mục chữ của agent; `run` = bước chạy thứ mấy. */
function talk(...turns: { user: string; reply: string[]; run?: number; turn?: number }[]): TranscriptEntry[] {
  let n = 0;
  return turns.flatMap(({ user, reply, run = 1, turn }, i) =>
    [{ type: 'user' as const, text: user }, ...reply.map((text) => ({ type: 'text' as const, text }))].map((item) => ({
      id: `e:${String(++n).padStart(8, '0')}`, stepRunId: fakeId(run, '01S'), turn: turn ?? i + 1, ts: n, item,
    })),
  );
}
/** Các khối đọc được, qua đúng đường hội thoại dùng để chọn câu trả lời. */
function cardsRows(entries: TranscriptEntry[]) {
  let found: ReturnType<typeof draftBlocks> = [];
  withReplyBlocks([], entries, [{ ...draftReader, read: (replies) => ((found = draftBlocks(replies)), []) }]);
  return found;
}

function setup(entries: TranscriptEntry[], projectId: string | null = PROJECT) {
  const engine = createFakeEngine();
  engine.handle('session.get', () => ({ ...session, projectId }));
  engine.handle('workflow.list', () => ({ items: [] }));
  engine.handle('input.submit', () => ({ session }));
  registerFakeTranscript(engine, new Map([[session.id, entries]]));
  return renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
}

describe('đọc khối thẻ trong hội thoại (T-17-87)', () => {
  it('AC-04-17: khối ở câu trả lời của tin thường, hay ở tin người dùng, chỉ là chữ', () => {
    expect(cardsRows(talk({ user: 'cho tôi ví dụ', reply: [block([card('A')])] }))).toEqual([]);
    expect(cardsRows(talk({ user: block([card('A')]), reply: ['xong'] }))).toEqual([]);
    expect(cardsRows(talk({ user: ask, reply: ['Bạn muốn chia theo màn nào?'] }))).toEqual([]);
  });

  it('F17 R43: nhắn tiếp bằng "Gửi" sau một lượt "Soạn thẻ" thì khối mới vẫn đọc được và thành khối mới nhất', () => {
    const rows = cardsRows(talk({ user: ask, reply: [block([card('A')])] }, { user: 'thêm một thẻ', reply: [block([card('A'), card('B')])] }, { user: 'cảm ơn', reply: ['Không có gì.'] }));
    expect(rows.map((r) => [r.turn, r.latest])).toEqual([[1, false], [2, true]]);
  });

  it('F17 R43: sau tin có phần kèm loại khác thì khối thẻ lại chỉ là chữ', () => {
    expect(splitDraftMessage(askOther)?.kind).toBe('sprint-suggestion');
    expect(cardsRows(talk({ user: ask, reply: ['được'] }, { user: askOther, reply: [block([card('A')])] }, { user: 'tiếp', reply: [block([card('B')])] }))).toEqual([]);
  });

  it('F17 R43: hai khối ở hai mục của cùng một câu trả lời là sai khuôn', () => {
    expect(cardsRows(talk({ user: ask, reply: [block([card('A')]), block([card('B')])] }))).toMatchObject([{ read: { state: 'broken', problems: [{ reason: 'several' }] } }]);
  });

  it('F17 R43: chỉ khối mới nhất là `latest`; hai bước chạy cùng số lượt không lẫn nhau', () => {
    const rows = cardsRows(talk({ user: ask, reply: [block([card('A')])] }, { user: ask, reply: [block([card('B')])], run: 2, turn: 1 }));
    expect(rows).toMatchObject([
      { stepRunId: fakeId(1, '01S'), turn: 1, latest: false, read: { cards: [{ title: 'A' }] } },
      { stepRunId: fakeId(2, '01S'), turn: 1, latest: true, read: { cards: [{ title: 'B' }] } },
    ]);
  });
});

describe('nhiều bộ đọc khối trong hội thoại (T-17-87)', () => {
  const NOTE = 'aidev-note';
  const note = '```aidev-note\nchào\n```';
  const notes: ReplyReader = {
    fence: NOTE,
    writing: null,
    asked: askedWith('sprint-suggestion'),
    read: (replies) => replies.flat().filter((e) => replyText(e).includes(NOTE)).map((e) => ({ after: e.id, view: 'thẻ ghi chú', hideFence: true })),
  };
  const kinds = (entries: TranscriptEntry[], readers = [draftReader, notes]) =>
    withReplyBlocks(buildRows(entries), entries, readers).flatMap((r) => (r.kind === 'block' ? [r.key.split(':').at(-1)] : r.kind === 'text' ? [`chữ ${r.hideFences ?? 'nguyên'}`] : []));

  it('mỗi bộ chỉ đọc câu trả lời của loại tin mình, kể cả khi câu đó có khối của loại kia', () => {
    expect(kinds(talk({ user: ask, reply: [block([card('A')]), note] }, { user: askOther, reply: [note, block([card('B')])] }, { user: 'sửa lại', reply: [note] }))).toEqual([
      `chữ ${DRAFT_FENCE}`, DRAFT_FENCE, 'chữ nguyên',
      `chữ ${NOTE}`, NOTE, 'chữ nguyên',
      `chữ ${NOTE}`, NOTE,
    ]);
  });

  it('hai bộ cùng đọc một câu thì chữ của câu đó bỏ cả hai khối, khối lạ vẫn còn', () => {
    const text = `${block([card('A')])}\n\n${note}\n\n\`\`\`json\n{"x":1}\n\`\`\``;
    const both = [draftReader, { ...notes, asked: () => true }];
    const entries = talk({ user: ask, reply: [text] });
    expect(kinds(entries, both)).toEqual([`chữ ${DRAFT_FENCE} ${NOTE}`, DRAFT_FENCE, NOTE]);
    const row = withReplyBlocks(buildRows(entries), entries, both).find((r) => r.kind === 'text');
    renderWithEngine(<SafeMarkdown text={text} hideFences={row?.kind === 'text' ? row.hideFences : undefined} />);
    expect(document.querySelector('.md')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Đây là danh sách. {"x":1}');
  });

  it('không có bộ đọc thì mọi khối chỉ là chữ; đang viết thì chỉ rút gọn khối của loại đang chờ', () => {
    const said = talk({ user: ask, reply: [block([card('A')])] });
    expect(kinds(said, [])).toEqual(['chữ nguyên']);
    const waiting = (user: string) => writingBlock(talk({ user, reply: [] }), [draftReader, notes])?.fence;
    expect([waiting(ask), waiting(askOther), waiting('chào')]).toEqual([DRAFT_FENCE, NOTE, undefined]);
  });
});

describe('dòng khối thẻ (T-17-87)', () => {
  it('AC-17-53: khối đúng hiện "8 thẻ nháp", không hiện JSON, không gọi lệnh nào của bảng', async () => {
    const { engine } = setup(talk({ user: ask, reply: [block(Array.from({ length: 8 }, (_, i) => card(`Việc ${i}`)))] }));
    await screen.findByText('8 thẻ nháp');
    expect(screen.getByText('Đây là danh sách.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('sizeReason');
    expect(engine.calls.filter((c) => c.name.startsWith('board.') && c.name !== 'board.get')).toEqual([]);
  });

  it('F17 R43: sửa danh sách bằng nút "Gửi" thì vẫn có "Xem và tạo", không hiện JSON; khối cũ chỉ để xem', async () => {
    setup(talk({ user: ask, reply: [block([card('A')])] }, { user: 'Thêm một thẻ hướng dẫn', reply: [block([card('A'), card('B')])] }));
    await screen.findByText('2 thẻ nháp');
    expect(screen.getAllByRole('button', { name: 'Xem và tạo' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Xem' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('sizeReason');
  });

  it('AC-17-54: khối sai nói đúng chỗ sai và giữ nguyên chữ; "Nhờ AI sửa lỗi" gửi một tin "Soạn thẻ" có các lỗi đó', async () => {
    const { engine } = setup(talk({ user: ask, reply: [block([card('A'), card('B', { size: 'L', owner: 'x' })])] }));
    await screen.findByText('Thẻ 2: mục "Cỡ" thiếu hoặc sai.');
    expect(screen.getByText('Thẻ 2: có mục lạ "owner".')).toBeTruthy();
    expect(document.querySelector('.md pre')?.textContent).toContain('sizeReason');
    fireEvent.click(screen.getByRole('button', { name: 'Nhờ AI sửa lỗi' }));
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'input.submit')).toBe(true));
    const sent = engine.calls.find((c) => c.name === 'input.submit')?.input as { text: string };
    expect(splitDraftMessage(sent.text)?.text).toContain('- Thẻ 2: mục "Cỡ" thiếu hoặc sai.');
  });

  it('AC-17-54: khối dở và khối 21 thẻ nói đúng lý do; đã có khối mới hơn thì khối cũ không còn nút sửa', async () => {
    const cut = block([card('A')]).slice(0, -4);
    setup(talk({ user: ask, reply: [cut] }, { user: ask, reply: [block(Array.from({ length: 21 }, () => card('A')))] }));
    await screen.findByText('Danh sách bị dừng giữa chừng, chưa viết xong.');
    expect(screen.getByText('Có 21 thẻ, tối đa 20 thẻ một lần.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Nhờ AI sửa lỗi' })).toHaveLength(1);
  });

  it('F04 R11: chat không có project thì khối chỉ là chữ', async () => {
    setup(talk({ user: ask, reply: [block([card('A')])] }), null);
    await waitFor(() => expect(document.querySelector('.md pre')?.textContent).toContain('sizeReason'));
    expect(screen.queryByText('1 thẻ nháp')).toBeNull();
  });

  it('F17 R44: bấm mở thì đưa đúng nguồn, thẻ và khối mới hay cũ', async () => {
    const engine = createFakeEngine();
    registerFakeTranscript(engine, new Map([[session.id, talk({ user: ask, reply: [block([card('A')])] }, { user: ask, reply: [block([card('B')])] })]]));
    const open = vi.fn<(d: OpenedDrafts) => void>();
    renderWithEngine(
      <DraftActionsContext value={{ sessionId: session.id, canSend: true, ask: () => Promise.resolve(), open }}>
        <ReplyReadersContext value={[draftReader]}>
          <ConversationTab sessionId={session.id} />
        </ReplyReadersContext>
      </DraftActionsContext>,
      { engine },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem và tạo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xem' }));
    expect(open.mock.calls.map(([d]) => [d.latest, d.cards.map((c) => ('title' in c ? c.title : ''))[0], d.source])).toEqual([
      [true, 'B', { kind: 'chat', sessionId: session.id, stepRunId: fakeId(1, '01S'), turn: 2 }],
      [false, 'A', { kind: 'chat', sessionId: session.id, stepRunId: fakeId(1, '01S'), turn: 1 }],
    ]);
  });
});
