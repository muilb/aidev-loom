// @vitest-environment jsdom
// Dòng Memory mỗi lượt agent (F03 R14, AC-03-13): số liệu lấy nguyên từ `session.memoryUsage`.
import type { Id, SessionMemoryUsageGroup, TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeInjected, fakeMemoryGroup, fakeRead, registerFakeMemoryUsage } from '../fake/memory.ts';
import { fakeId, fakeTranscript, fakeTurn, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ConversationTab, doneCounts, firstTurnKeys } from './ConversationTab.tsx';
import { compactTokens, summarizeMemory } from './memory.ts';
import { buildRows } from './model.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S1 = fakeId(201);
/** `fakeTurn` dùng cùng một step run cho mọi lượt. */
const RUN = fakeId(1, '01S');

function setup(groups: SessionMemoryUsageGroup[] | null, entries: TranscriptEntry[] = fakeTranscript(S1, 1), lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  registerFakeTranscript(engine, new Map([[S1, entries]]));
  if (groups) registerFakeMemoryUsage(engine, new Map([[S1, groups]]));
  return renderWithEngine(<ConversationTab sessionId={S1} />, { engine, lng });
}

const memCalls = (engine: ReturnType<typeof createFakeEngine>) => engine.calls.filter((c) => c.name === 'session.memoryUsage');

describe('transcript/memory (F03 R14)', () => {
  it('AC-03-13: 2 engine + 1 Jev được chèn, 1 mục tự đọc → 3 mục, mục tự đọc tách riêng', () => {
    const s = summarizeMemory(fakeMemoryGroup(RUN));
    expect(s).toMatchObject({ count: 3, byReason: { engine: 2, jev: 1, default: 0 }, tokens: 1200, level: 'standard', strategy: 'score@1' });
    expect(s.reads.map((r) => r.unitId)).toEqual(['session-cookie']);
    expect(s.byLevel.map((g) => [g.level, g.records.map((r) => r.unitId)])).toEqual([
      ['map', ['auth-moc']],
      ['summary', ['auth-token-refresh', 'retry-policy']],
    ]);
  });

  it('mục cắt vì trần không tính vào số mục; shadow chọn khác → +a / −b theo unitId', () => {
    const s = summarizeMemory(
      fakeMemoryGroup(RUN, [
        fakeInjected('a'),
        fakeInjected('b'),
        fakeInjected('c', { reason: 'budget' }),
        fakeInjected('a', { mode: 'shadow', strategy: 'navigate@1' }),
        fakeInjected('x', { mode: 'shadow', strategy: 'navigate@1' }),
        fakeInjected('y', { mode: 'shadow', strategy: 'navigate@1' }),
        fakeInjected('z', { mode: 'shadow', strategy: 'navigate@1', reason: 'budget' }),
        fakeInjected('a', { mode: 'shadow', strategy: 'same@1' }),
        fakeInjected('b', { mode: 'shadow', strategy: 'same@1' }),
      ]),
    );
    expect(s.count).toBe(2);
    expect(s.cut.map((r) => r.unitId)).toEqual(['c']);
    // `same@1` chọn y hệt active → không có dòng.
    expect(s.shadow).toEqual([{ strategy: 'navigate@1', added: 2, removed: 1 }]);
  });

  it('token gọn theo ngôn ngữ', () => {
    expect(compactTokens(850, 'vi')).toBe('850');
    expect(compactTokens(6200, 'vi')).toBe('6,2k');
    expect(compactTokens(6200, 'ja')).toBe('6.2k');
  });

  it('chỉ lượt đầu tiên của mỗi step run có dòng Memory; đếm lượt đã xong theo step run', () => {
    const entries = [...fakeTranscript(S1, 2), ...fakeTurn(S1, 3).map((e) => ({ ...e, stepRunId: fakeId(2, '01S') }))];
    const rows = buildRows(entries);
    const turns = rows.filter((r) => r.kind === 'turn');
    expect([...firstTurnKeys(rows)]).toEqual([turns[0]?.key, turns[2]?.key]);
    const done = { ...entries[0], id: 'd', item: { type: 'done', sdkSessionId: 's', finalText: 'x' } } as TranscriptEntry;
    expect(doneCounts([done, done]).get(RUN)).toBe(2);
  });

  it('AC-03-13 (UI): dòng "Memory: 3 mục (2 engine, 1 Jev)", bung ra có điểm + lý do, mục tự đọc có dấu riêng', async () => {
    const { engine } = setup([fakeMemoryGroup(RUN)]);
    const line = await screen.findByRole('button', { name: /^Memory:/ });
    expect(line.textContent).toBe('▸ Memory: 3 mục (2 engine, 1 Jev) · ≈ 1,2k token (standard, score@1) · agent tự đọc 1');
    expect(line.getAttribute('aria-expanded')).toBe('false');
    expect(memCalls(engine).at(-1)?.input).toMatchObject({ sessionId: S1, stepRunId: RUN, limit: 1 });

    await userEvent.click(line);
    expect(line.getAttribute('aria-expanded')).toBe('true');
    const detail = document.getElementById(line.getAttribute('aria-controls') ?? '');
    const text = detail?.textContent ?? '';
    expect(text).toContain('Cấp bản đồ');
    expect(text).toContain('auth-token-refresh · team · ≈ 600 token · điểm 4,8 · engine');
    expect(text).toContain('retry-policy · team · ≈ 480 token · điểm 3,1 · Jev');
    const read = screen.getByRole('region', { name: 'Agent tự mở đọc' });
    expect(read.querySelector('.tr-mem-badge')?.textContent).toBe('tự đọc');
    expect(read.textContent).toContain('session-cookie · team · 2.048 byte');
  });

  it('nhiều lượt cùng step run → chỉ một dòng Memory; shadow chọn khác → thêm dòng', async () => {
    const group = fakeMemoryGroup(RUN, [fakeInjected('a'), fakeInjected('x', { mode: 'shadow', strategy: 'navigate@1' })]);
    setup([group], fakeTranscript(S1, 3));
    await screen.findByRole('button', { name: /Memory:/ });
    expect(screen.getAllByRole('button', { name: /Memory:/ })).toHaveLength(1);
    expect(screen.getByText('navigate@1: +1 / −1 mục')).toBeTruthy();
  });

  it('cắt vì trần và bản ghi vượt trần hiện trong danh sách', async () => {
    setup([{ ...fakeMemoryGroup(RUN, [fakeInjected('a'), fakeInjected('big', { reason: 'budget', level: 'full' })]), moreRecords: 7 }]);
    await userEvent.click(await screen.findByRole('button', { name: /Memory:/ }));
    expect(screen.getByRole('region', { name: 'Cắt vì hết trần token' }).textContent).toContain('big · team · ≈ 400 token · điểm 4,5 · cắt vì trần');
    expect(screen.getByText('Còn 7 bản ghi không hiện (vượt trần 500).')).toBeTruthy();
  });

  it('step run không có bản ghi, hoặc engine lỗi → không có dòng Memory', async () => {
    const { unmount } = setup([]);
    await screen.findByText('Xong lượt 1.');
    expect(screen.queryByRole('button', { name: /Memory:/ })).toBeNull();
    unmount();
    // Không đăng ký handler: engine giả trả lỗi.
    const { engine } = setup(null);
    await screen.findByText('Xong lượt 1.');
    await waitFor(() => expect(memCalls(engine)).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /Memory:/ })).toBeNull();
  });

  it('lượt kết thúc (done) → tải lại để có mục agent vừa tự đọc', async () => {
    const store = new Map<Id, SessionMemoryUsageGroup[]>([[S1, [fakeMemoryGroup(RUN, [fakeInjected('a')])]]]);
    const engine = createFakeEngine();
    registerFakeTranscript(engine, new Map([[S1, fakeTranscript(S1, 1)]]));
    registerFakeMemoryUsage(engine, store);
    renderWithEngine(<ConversationTab sessionId={S1} />, { engine });
    await screen.findByRole('button', { name: /Memory: 1 mục/ });
    store.set(S1, [fakeMemoryGroup(RUN, [fakeInjected('a'), fakeRead('b')])]);
    const done: TranscriptEntry = { id: `${S1}:99999999`, stepRunId: RUN, turn: 1, ts: 9_999, item: { type: 'done', sdkSessionId: 's', finalText: 'x' } };
    act(() => engine.emit(`session:${S1}`, [{ type: 'transcript', entries: [done] }]));
    await screen.findByRole('button', { name: /agent tự đọc 1$/ });
    expect(memCalls(engine)).toHaveLength(2);
  });

  it('tiếng Nhật', async () => {
    setup([fakeMemoryGroup(RUN)], fakeTranscript(S1, 1), 'ja');
    const line = await screen.findByRole('button', { name: /メモリ:/ });
    expect(line.textContent).toBe('▸ メモリ: 3 件 (エンジン 2, Jev 1) · ≈ 1.2k トークン (standard, score@1) · エージェントが自分で読んだ 1 件');
  });
});
