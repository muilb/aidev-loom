// T-04-34 (F03 R4c): ghép chữ dở, đóng khối, chỗ đặt khối bị ngắt, đóng tạm markdown dở. Hàm thuần.
// T-04-36 (F03 R4d): nạp bản hiện tại khi mở lại session, ghép tiếp theo `seq`.
import type { PartialTextEndReason, TranscriptEntry } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { fakeId } from '../fake/transcript.ts';
import { buildRows } from './model.ts';
import { closeOpenMarkdown } from './partial-markdown.ts';
import {
  EMPTY_PARTIAL, MAX_INTERRUPTED, forgetClosed, interruptOpen, partialEventsOf, reducePartial, seedPartial, withInterrupted, type PartialState,
  type PartialTextEvent,
} from './partial.ts';

const RUN = fakeId(1, '01S');
const OTHER = fakeId(2, '01S');
const patch = (seq: number, from: number, text: string, block = 0, stepRunId = RUN): PartialTextEvent => ({ type: 'text_partial', stepRunId, turn: 1, block, seq, from, text });
const end = (reason: PartialTextEndReason, block = 0): PartialTextEvent => ({ type: 'text_partial_end', stepRunId: RUN, turn: 1, block, reason });
const run = (...events: PartialTextEvent[]): PartialState => events.reduce(reducePartial, EMPTY_PARTIAL);

describe('reducePartial', () => {
  it('ghép bản vá nối dài và bản vá viết lại từ giữa (phần che gộp lại)', () => {
    const s = run(patch(1, 0, 'Xin '), patch(2, 4, 'chào '), patch(3, 4, 'bạn '));
    expect(s.open).toMatchObject({ key: `partial:${RUN}:1:0`, text: 'Xin bạn ', turn: 1, stepRunId: RUN, seq: 3 });
    expect(s.interrupted).toEqual([]);
  });

  it('mất một bản vá (`seq` nhảy) → bỏ chữ dở, chờ bản đầy đủ; bản vá sau chỉ ghép được khi viết lại từ đầu', () => {
    const broken = run(patch(1, 0, 'Xin '), patch(3, 4, 'bạn '));
    expect(broken.open).toBeNull();
    expect(reducePartial(broken, patch(4, 8, 'nữa '))).toBe(broken);
    expect(reducePartial(broken, patch(5, 0, 'Xin chào ')).open).toMatchObject({ text: 'Xin chào ', seq: 5 });
  });

  it('`from` vượt chữ đang có dù `seq` liền → bỏ chữ dở', () => {
    expect(run(patch(1, 0, 'Xin '), patch(2, 9, 'bạn ')).open).toBeNull();
  });

  it('bản vá đã có (`seq` ≤ số đã ghép) → bỏ qua, chữ không lặp', () => {
    const s = run(patch(1, 0, 'Xin '), patch(2, 4, 'chào '));
    expect(reducePartial(s, patch(2, 4, 'chào '))).toBe(s);
    expect(reducePartial(s, patch(1, 0, 'Xin '))).toBe(s);
  });

  it.each(['final', 'discarded'] as const)('đóng `%s` → xoá, không giữ', (reason) => {
    expect(run(patch(1, 0, 'a '), end(reason))).toMatchObject({ open: null, interrupted: [] });
  });

  it.each(['stopped', 'failed'] as const)('đóng `%s` → giữ phần đã hiện, thành bị ngắt', (reason) => {
    const s = run(patch(1, 0, 'đang viết '), end(reason));
    expect(s.open).toBeNull();
    expect(s.interrupted).toMatchObject([{ key: `partial:${RUN}:1:0`, text: 'đang viết ' }]);
  });

  it('đóng khối khác (hoặc khối đã bỏ vì vá hỏng) → chữ trên màn không đổi', () => {
    const s = run(patch(1, 0, 'a ', 1));
    expect(reducePartial(s, end('stopped', 0))).toBe(s);
    expect(reducePartial(EMPTY_PARTIAL, end('stopped'))).toMatchObject({ open: null, interrupted: [] });
  });

  it('khối mới tới khi khối cũ chưa đóng → khối mới bắt đầu từ chữ rỗng', () => {
    expect(run(patch(1, 0, 'cũ '), patch(1, 0, 'mới ', 1)).open).toMatchObject({ key: `partial:${RUN}:1:1`, text: 'mới ' });
  });

  it('session rời running → khối mở thành bị ngắt; không có khối mở thì giữ nguyên state', () => {
    expect(interruptOpen(run(patch(1, 0, 'x ')))).toMatchObject({ open: null, interrupted: [{ text: 'x ' }] });
    expect(interruptOpen(EMPTY_PARTIAL)).toBe(EMPTY_PARTIAL);
  });

  it(`giữ tối đa ${MAX_INTERRUPTED} khối bị ngắt, bỏ khối cũ nhất`, () => {
    const events = Array.from({ length: MAX_INTERRUPTED + 2 }, (_, i) => [patch(1, 0, `k${i} `, i), end('stopped', i)]).flat();
    const s = run(...events);
    expect(s.interrupted).toHaveLength(MAX_INTERRUPTED);
    expect(s.interrupted[0]?.text).toBe('k2 ');
  });

  it('partialEventsOf: chỉ event chữ dở, đúng thứ tự, lọc theo step run', () => {
    const events = [{ type: 'transcript' as const, entries: [] as unknown as [TranscriptEntry] }, patch(1, 0, 'a '), patch(1, 0, 'b ', 0, OTHER), end('final')];
    expect(partialEventsOf(events).map((e) => e.type)).toEqual(['text_partial', 'text_partial', 'text_partial_end']);
    expect(partialEventsOf(events, OTHER)).toEqual([patch(1, 0, 'b ', 0, OTHER)]);
  });
});

describe('seedPartial (F03 R4d, AC-03-22)', () => {
  const snap = (seq: number, text: string, block = 0, turn = 1) => ({ stepRunId: RUN, turn, block, seq, text });

  it('mở lại giữa lúc đang viết → nạp bản hiện tại; bản vá cũ tới sau bị bỏ, bản kế tiếp ghép tiếp, không lặp', () => {
    const seeded = seedPartial(EMPTY_PARTIAL, snap(2, 'Xin chào'));
    expect(seeded.open).toMatchObject({ key: `partial:${RUN}:1:0`, seq: 2, text: 'Xin chào' });
    const s = [patch(2, 3, ' chào'), patch(3, 8, ' bạn')].reduce(reducePartial, seeded);
    expect(s.open).toMatchObject({ seq: 3, text: 'Xin chào bạn' });
  });

  it('bản vá tới trước câu trả lời: cũ hơn bản hiện tại → bản hiện tại thay; đã đi xa hơn (cùng khối hay khối sau) → giữ', () => {
    expect(seedPartial(run(patch(1, 0, 'Xin ')), snap(2, 'Xin chào')).open).toMatchObject({ seq: 2, text: 'Xin chào' });
    const further = run(patch(1, 0, 'Xin '), patch(2, 4, 'chào '), patch(3, 9, 'bạn '));
    expect(seedPartial(further, snap(2, 'Xin chào'))).toBe(further);
    const next = run(patch(1, 0, 'khối sau ', 1));
    expect(seedPartial(next, snap(4, 'khối trước'))).toBe(next);
  });

  it('không có khối đang viết → giữ nguyên; khối bị ngắt không bị đụng', () => {
    const s = run(patch(1, 0, 'dừng '), end('stopped'));
    expect(seedPartial(s, null)).toBe(s);
    expect(seedPartial(s, snap(1, 'khối mới', 1)).interrupted).toEqual(s.interrupted);
  });
});

describe('T-04-37: khối đã đóng không mở lại', () => {
  const snap = (seq: number, text: string, block = 0, turn = 1, stepRunId = RUN) => ({ stepRunId, turn, block, seq, text });
  const REASONS = ['final', 'discarded', 'stopped', 'failed'] as const;

  it.each(REASONS)('đóng `%s` rồi bản hiện tại hay bản vá từ đầu của khối đó mới tới → bỏ qua', (reason) => {
    const s = run(patch(1, 0, 'cũ '), end(reason));
    expect(seedPartial(s, snap(1, 'cũ'))).toBe(s);
    expect(reducePartial(s, patch(1, 0, 'cũ '))).toBe(s);
    expect(reducePartial(s, patch(5, 0, 'cũ viết lại '))).toBe(s);
  });

  it('khối đóng khi chưa có trên màn (event đóng tới trước bản hiện tại) → bản hiện tại của nó vẫn bị bỏ', () => {
    const s = run(end('final', 1));
    expect(s.open).toBeNull();
    expect(seedPartial(s, snap(3, 'khối 1', 1)).open).toBeNull();
    expect(seedPartial(s, snap(3, 'khối 0', 0)).open).toBeNull();
  });

  it('khối sau, lượt sau, step run sau vẫn mở bình thường', () => {
    const s = run(patch(1, 0, 'cũ '), end('final', 0));
    expect(reducePartial(s, patch(1, 0, 'mới ', 1)).open).toMatchObject({ block: 1, text: 'mới ' });
    expect(seedPartial(s, snap(2, 'lượt sau', 0, 2)).open).toMatchObject({ turn: 2, text: 'lượt sau' });
    expect(reducePartial(s, patch(1, 0, 'bước sau ', 0, OTHER)).open).toMatchObject({ stepRunId: OTHER, text: 'bước sau ' });
  });

  it('khối mới đang viết → bản vá của khối trước nó tới muộn không thay chỗ', () => {
    const s = run(patch(1, 0, 'cũ '), patch(1, 0, 'mới ', 1));
    expect(reducePartial(s, patch(2, 0, 'cũ viết lại '))).toBe(s);
  });

  it('session rời running → khối bị ngắt không hiện lại ở chỗ đang viết', () => {
    const s = interruptOpen(run(patch(1, 0, 'x ')));
    expect(seedPartial(s, snap(1, 'x'))).toBe(s);
  });

  it('engine mới chạy lại lượt cũ, đánh số khối từ đầu → `forgetClosed` cho khối đó mở lại; khối bị ngắt còn nguyên', () => {
    const s = forgetClosed(run(patch(1, 0, 'dở '), end('stopped')));
    expect(s.interrupted).toHaveLength(1);
    expect(reducePartial(s, patch(1, 0, 'viết lại ')).open).toMatchObject({ block: 0, text: 'viết lại ' });
    expect(forgetClosed(EMPTY_PARTIAL)).toBe(EMPTY_PARTIAL);
  });
});

describe('withInterrupted', () => {
  const entry = (n: number, turn: number, item: TranscriptEntry['item']): TranscriptEntry => ({ id: `e${n}`, stepRunId: RUN, turn, ts: n, item });
  const entries = [
    entry(1, 1, { type: 'turn', agent: { provider: 'claude', model: 'sonnet' } }),
    entry(2, 1, { type: 'text', text: 'trước' }),
    entry(3, 1, { type: 'error', code: 'aborted', message: 'dừng', retryable: false }),
    entry(4, 2, { type: 'user', text: 'hỏi tiếp' }),
  ];
  const block = (turn: number) => ({ key: `partial:${RUN}:${turn}:0`, stepRunId: RUN, turn, block: 0, seq: 1, text: `dở ${turn}` });

  it('khối bị ngắt đứng ngay trước dòng dừng / lỗi của chính lượt đó, kể cả khi đã có lượt sau', () => {
    const rows = withInterrupted(buildRows(entries), entries, [block(1)]);
    expect(rows.map((r) => r.key)).toEqual(['e1', 'e2', `partial:${RUN}:1:0`, 'e3', 'e4']);
    expect(rows[2]).toEqual({ kind: 'interrupted', key: `partial:${RUN}:1:0`, text: 'dở 1' });
  });

  it('lượt không có dòng lỗi (session rời running) → ở cuối; không có khối → trả nguyên mảng', () => {
    const rows = buildRows(entries);
    expect(withInterrupted(rows, entries, [block(2)]).map((r) => r.key).at(-1)).toBe(`partial:${RUN}:2:0`);
    expect(withInterrupted(rows, entries, [])).toBe(rows);
  });
});

describe('closeOpenMarkdown', () => {
  it('khối code chưa đóng → thêm rào đóng cùng loại; đã đóng / rào có info string không tính là đóng', () => {
    expect(closeOpenMarkdown('Xem:\n```ts\nconst a = 1')).toBe('Xem:\n```ts\nconst a = 1\n```');
    expect(closeOpenMarkdown('~~~~\nx\n~~~')).toBe('~~~~\nx\n~~~\n~~~~');
    expect(closeOpenMarkdown('```\nx\n```\nxong')).toBe('```\nx\n```\nxong');
    expect(closeOpenMarkdown('```\n```js\n')).toBe('```\n```js\n```');
  });

  it('bảng mới có hàng đầu hoặc hàng phân cách còn dở → hàng phân cách tạm đủ số cột', () => {
    expect(closeOpenMarkdown('Bảng:\n| a | b |')).toBe('Bảng:\n| a | b |\n| --- | --- |');
    expect(closeOpenMarkdown('| a | b |\n| -')).toBe('| a | b |\n| --- | --- |');
    expect(closeOpenMarkdown('| a | b |\n')).toBe('| a | b |\n| --- | --- |');
  });

  it('bảng đã thành hình, hàng dữ liệu dở, chữ thường → không đổi', () => {
    for (const s of ['| a | b |\n|---|---|', '| a | b |\n|---|---|\n| 1 | 2 |', '| a | b |\n|---|---|\n| 1', 'a | b', '| chỉ một ống', 'Xin chào ']) {
      expect(closeOpenMarkdown(s)).toBe(s);
    }
  });
});
