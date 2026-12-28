// @vitest-environment jsdom
// T-04-34 (F03 R4c, AC-03-18…21 phần giao diện): chữ dở hiện dần ở cuối lượt, bản đầy đủ thay tại chỗ, bị ngắt có nhãn,
// a11y, không chuyển động khi giảm chuyển động, markdown dở. Engine giả đẩy event đúng schema của `session:<id>`.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Id, PartialTextEndReason, SessionDetail, SessionTopicEvent, TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { memo } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, fakeTurn, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';
import { ConversationTab } from './ConversationTab.tsx';
import type * as SafeMarkdownModule from './SafeMarkdown.tsx';

// Đếm số lần vẽ markdown theo nội dung (AC-03-20): bọc bản thật, không đổi cách vẽ.
const renders = vi.hoisted(() => new Map<string, number>());
const memoryRenders = vi.hoisted(() => ({ n: 0 }));
// Dòng Memory dưới lượt (F03 R14) cũng không được vẽ lại theo chữ dở.
vi.mock('./MemoryLine.tsx', () => ({
  MemoryLine: () => {
    memoryRenders.n += 1;
    return null;
  },
}));
vi.mock('./SafeMarkdown.tsx', async (importOriginal) => {
  const real = await importOriginal<typeof SafeMarkdownModule>();
  const Real = real.SafeMarkdown;
  return { ...real, SafeMarkdown: memo(function Counted({ text }: { text: string }) {
    renders.set(text, (renders.get(text) ?? 0) + 1);
    return <Real text={text} />;
  }) };
});

beforeAll(() => installFakeLayout());
beforeEach(() => {
  renders.clear();
  memoryRenders.n = 0;
});
afterEach(cleanup);

const css = readFileSync(resolve(fileURLToPath(import.meta.url), '../transcript.css'), 'utf8').replace(/\/\*[^]*?\*\//g, '');

const CHAT = fakeSession({ chat: true, state: 'running' });
const AGENT = { provider: 'claude', model: 'sonnet' };
const RUN = fakeId(1, '01S');
const TURN = 2;
const HISTORY = fakeTurn(CHAT.id, 1);

const partial = (from: number, text: string, stepRunId = RUN, seq = 1): SessionTopicEvent => ({ type: 'text_partial', stepRunId, turn: TURN, block: 0, seq, from, text });
const end = (reason: PartialTextEndReason): SessionTopicEvent => ({ type: 'text_partial_end', stepRunId: RUN, turn: TURN, block: 0, reason });
const entry = (n: number, item: TranscriptEntry['item']): TranscriptEntry => ({ id: `${CHAT.id}:t2-${n}`, stepRunId: RUN, turn: TURN, ts: 2_000 + n, item });
const transcript = (...entries: TranscriptEntry[]): SessionTopicEvent => ({ type: 'transcript', entries: entries as [TranscriptEntry] });

const open = () => document.querySelector('.tr-partial-open');
const cut = () => document.querySelector('.tr-partial-cut');
const log = () => screen.getByRole('log', { name: 'Hội thoại' });

function setup(session: SessionDetail = CHAT, store = new Map<Id, TranscriptEntry[]>([[CHAT.id, HISTORY]]), lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  registerFakeTranscript(engine, store);
  const r = renderWithEngine(<ConversationTab sessionId={session.id} session={session} />, { engine, lng });
  const push = (...events: SessionTopicEvent[]) => act(() => engine.emit(`session:${session.id}`, events as [SessionTopicEvent]));
  return { ...r, engine, push, store };
}

describe('chữ dở (F03 R4c)', () => {
  it('AC-03-18: chữ hiện dần ở cuối; bản đầy đủ thay tại chỗ, chỉ một lần; mở lại màn chỉ còn bản đầy đủ', async () => {
    const s = setup();
    await screen.findByText('Xong lượt 1.');
    s.push(transcript(entry(0, { type: 'user', text: 'Hỏi tiếp' }), entry(1, { type: 'turn', agent: AGENT })));
    s.push(partial(0, 'Câu trả lời '));
    await waitFor(() => expect(open()?.textContent).toBe('Câu trả lời'));
    s.push(partial(12, 'đang tới ', RUN, 2));
    await waitFor(() => expect(open()?.textContent).toBe('Câu trả lời đang tới'));

    // Không lúc nào chữ dở và bản đầy đủ cùng có trên màn.
    let both = false;
    const watch = new MutationObserver(() => {
      both ||= open() !== null && log().textContent.includes('Câu trả lời đang tới đây.');
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    const final = entry(2, { type: 'text', text: 'Câu trả lời đang tới đây.' });
    s.push(end('final'), transcript(final));
    await waitFor(() => expect(screen.getAllByText('Câu trả lời đang tới đây.')).toHaveLength(1));
    watch.disconnect();
    expect(both).toBe(false);
    expect(open()).toBeNull();
    expect(screen.queryByText(/Câu trả lời đang tới $/)).toBeNull();
    expect(log().textContent).toContain('Câu trả lời đang tới đây.');

    // Chữ dở không được lưu ở đâu: màn mới chỉ có mục transcript.
    cleanup();
    s.store.set(CHAT.id, [...HISTORY, final]);
    setup(CHAT, s.store);
    expect(await screen.findByText('Câu trả lời đang tới đây.')).toBeTruthy();
    expect(document.querySelector('.tr-partial')).toBeNull();
  });

  it.each(['stopped', 'failed'] as const)('AC-03-19: lượt `%s` giữa chừng → giữ phần đã hiện, mờ, có nhãn, trước dòng dừng / lỗi; mở lại thì mất', async (reason) => {
    const line = reason === 'stopped' ? 'Đã dừng lượt.' : 'Lượt agent gặp lỗi (internal).';
    const s = setup();
    await screen.findByText('Xong lượt 1.');
    s.push(partial(0, 'Phần đã viết '));
    await waitFor(() => expect(open()).not.toBeNull());
    const stop = entry(3, { type: 'error', code: reason === 'stopped' ? 'aborted' : 'internal', message: 'x', retryable: false });
    s.push(end(reason), transcript(stop));
    await waitFor(() => expect(cut()).not.toBeNull());
    expect(open()).toBeNull();
    expect(cut()?.textContent).toBe('Phần đã viếtBị ngắt — phần này không được lưu');
    expect(cut()?.compareDocumentPosition(screen.getByText(line))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    cleanup();
    s.store.set(CHAT.id, [...HISTORY, stop]);
    setup(CHAT, s.store);
    expect(await screen.findByText(line)).toBeTruthy();
    expect(document.querySelector('.tr-partial')).toBeNull();
  });

  it('AC-03-19: session rời running khi khối còn mở → bị ngắt có nhãn', async () => {
    const s = setup();
    await screen.findByText('Xong lượt 1.');
    s.push(partial(0, 'Đang viết dở '));
    await waitFor(() => expect(open()).not.toBeNull());
    s.rerender(<ConversationTab sessionId={CHAT.id} session={{ ...CHAT, state: 'failed' }} />);
    await waitFor(() => expect(cut()?.textContent).toContain('Bị ngắt — phần này không được lưu'));
    expect(open()).toBeNull();
  });

  it('AC-03-20: mỗi đợt chữ dở chỉ vẽ lại dòng chữ dở, không vẽ lại các mục khác', async () => {
    const s = setup();
    await screen.findByText('Xong lượt 1.');
    s.push(partial(0, 'một '));
    await waitFor(() => expect(open()).not.toBeNull());
    const before = new Map(renders);
    const memoryBefore = memoryRenders.n;
    expect(memoryBefore).toBeGreaterThan(0);
    s.push(partial(4, 'hai ', RUN, 2));
    s.push(partial(8, 'ba ', RUN, 3));
    await waitFor(() => expect(open()?.textContent).toBe('một hai ba'));
    for (const text of ['Xong lượt 1.', 'Trả lời **lượt 1**, xem `src/a1.ts`.']) expect(renders.get(text)).toBe(before.get(text));
    expect(renders.get('một hai ba ')).toBe(1);
    expect(memoryRenders.n).toBe(memoryBefore);
  });

  it('AC-03-21: vùng chữ dở aria-busy, ngoài mọi vùng live; câu trả lời vào vùng log khi xong', async () => {
    const s = setup();
    await screen.findByText('Xong lượt 1.');
    s.push(partial(0, 'Đang trả lời '));
    await waitFor(() => expect(open()).not.toBeNull());
    expect(open()?.getAttribute('aria-busy')).toBe('true');
    expect(open()?.closest('[role="log"], [role="status"], [role="alert"], [aria-live]')).toBeNull();
    expect(open()?.querySelector('[aria-live]')).toBeNull();
    s.push(end('final'), transcript(entry(2, { type: 'text', text: 'Đã trả lời xong.' })));
    await waitFor(() => expect(log().textContent).toContain('Đã trả lời xong.'));
  });

  it('tự cuộn theo chữ dở chỉ khi đang ở cuối, nhảy thẳng (không cuộn mượt)', async () => {
    const scrollTo = vi.spyOn(HTMLElement.prototype, 'scrollTo');
    const s = setup();
    await screen.findByText('Xong lượt 1.');
    s.push(partial(0, 'một '));
    await waitFor(() => expect(open()).not.toBeNull());
    scrollTo.mockClear();
    s.push(partial(4, 'hai ', RUN, 2));
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
    expect(scrollTo.mock.calls.map((c) => (c[0] as ScrollToOptions | undefined)?.behavior)).not.toContain('smooth');

    // Người dùng cuộn lên đọc đoạn cũ → không bị kéo xuống. (Chờ lần cuộn trước của danh sách ảo xong hẳn.)
    await new Promise((r) => setTimeout(r, 100));
    const region = screen.getByRole('region', { name: 'Hội thoại' });
    Object.defineProperty(region, 'scrollHeight', { configurable: true, value: 5_000 });
    region.scrollTop = 0;
    act(() => region.dispatchEvent(new Event('scroll')));
    scrollTo.mockClear();
    s.push(partial(8, 'ba ', RUN, 3));
    await waitFor(() => expect(open()?.textContent).toBe('một hai ba'));
    expect(scrollTo).not.toHaveBeenCalled();
    scrollTo.mockRestore();
  });

  it('AC-03-21: giảm chuyển động → không animation, không transition, không cuộn mượt', () => {
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\)\s*\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, '');
    expect(outside).not.toMatch(/animation\s*:/);
    expect(css).not.toMatch(/transition\s*:/);
    expect(css).not.toMatch(/scroll-behavior\s*:\s*smooth/);
    expect(css).toMatch(/prefers-reduced-motion: no-preference\)\s*\{\s*\.tr-partial-open[^{]*\{\s*animation/);
  });

  it('AC-03-21: markdown dở — khối code chưa đóng vẽ như khối code, bảng mới có hàng đầu vẽ như bảng, không HTML thô', async () => {
    const s = setup();
    await screen.findByText('Xong lượt 1.');
    s.push(partial(0, 'Ví dụ <script>window.__pwned = 1</script>\n```ts\nconst a = 1;\n'));
    await waitFor(() => expect(open()?.querySelector('pre code')?.textContent).toBe('const a = 1;\n'));
    expect(open()?.textContent).not.toContain('```');
    expect(open()?.querySelector('script')).toBeNull();
    expect(open()?.textContent).toContain('<script>');
    s.push(partial(0, 'Bảng:\n| Tên | Số |\n', RUN, 2));
    await waitFor(() => expect(open()?.querySelectorAll('th')).toHaveLength(2));
    expect(open()?.textContent).not.toContain('|');
  });

  it('session của workflow (bước agent) cũng hiện chữ dở ở cuối hội thoại', async () => {
    const flow = fakeSession({ state: 'running' });
    const engine = createFakeEngine();
    engine.handle('session.get', () => flow);
    registerFakeTranscript(engine, new Map([[flow.id, []]]));
    renderWithEngine(<SessionView sessionId={flow.id} />, { engine });
    await screen.findByText('Chưa có nội dung.');
    act(() => engine.emit(`session:${flow.id}`, [partial(0, 'Bước agent đang viết ', fakeId(7, '01R'))]));
    await waitFor(() => expect(open()?.textContent).toBe('Bước agent đang viết'));
  });

  it('NFR-10: nhãn bị ngắt tiếng Nhật', async () => {
    const s = setup(CHAT, undefined, 'ja');
    await screen.findByText('Xong lượt 1.');
    s.push(partial(0, '書きかけ '), end('stopped'));
    await waitFor(() => expect(cut()?.textContent).toContain('中断されました — この部分は保存されていません'));
  });
});
