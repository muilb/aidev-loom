// T-03-04: `session.get`, `session.transcript` (trang ≤ 200, mới nhất trước, cursor đi lùi), `session.events` (INV-11).
import fs from 'node:fs';
import { type DomainEventView, type SessionDetail, SessionTranscriptOutputSchema, type TranscriptEntry } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { listTurnFiles } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { bulkEvents, chatWithTranscript } from './helpers/session-data.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

type Page<T> = { items: T[]; nextCursor: string | null };
const transcript = (input: Record<string, unknown>) => ch.call<Page<TranscriptEntry>>('session.transcript', input);
const events = (input: Record<string, unknown>) => ch.call<Page<DomainEventView>>('session.events', input);

describe('kernel — query xem session (T-03-04)', () => {
  it('session.get trả SessionDetail; không có → not_found', async () => {
    ch = chatHarness();
    const s = await ch.create('a');
    await ch.settle();
    const d = await ch.call<SessionDetail>('session.get', { sessionId: s.id });
    expect(d).toMatchObject({ id: s.id, state: 'waiting', waitingFor: 'input' });
    await expect(ch.call('session.get', { sessionId: '01JF0000000000000000000ZZZ' })).rejects.toMatchObject({ error: { code: 'not_found' } });
  });

  it('AC-03-03: session.transcript trang mới nhất trước, không trang nào > 200, cursor đi lùi không trùng / sót, thứ tự tăng dần', async () => {
    ch = chatHarness();
    const { id } = await chatWithTranscript(ch, 30, 17);
    const all: TranscriptEntry[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Page<TranscriptEntry> = await transcript({ sessionId: id, limit: 200, ...(cursor ? { cursor } : {}) });
      expect(page.items.length).toBeLessThanOrEqual(200);
      all.unshift(...page.items);
      cursor = page.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    const fromDisk = 30 * 17;
    expect(all.length).toBeGreaterThan(fromDisk);
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    expect(all.map((e) => e.id)).toEqual([...all.map((e) => e.id)].sort());
    expect(all.at(-1)?.item).toEqual({ type: 'text', text: 't31-16' });
    const latest = await transcript({ sessionId: id, limit: 5 });
    expect(latest.items.map((e) => (e.item as { text: string }).text)).toEqual(['t31-12', 't31-13', 't31-14', 't31-15', 't31-16']);
    await expect(transcript({ sessionId: id, limit: 201 })).rejects.toThrow(); // schema contracts: limit ≤ 200
    await expect(transcript({ sessionId: id, cursor: 'rác' })).rejects.toMatchObject({ error: { code: 'invalid_input' } });
  });

  it('T-03-42: loại mục chưa biết (bản app mới hơn ghi) → bỏ qua, lật đủ các trang, mỗi lần đọc một dòng nhật ký không kèm nội dung', async () => {
    ch = chatHarness();
    const { id, stepRunId } = await chatWithTranscript(ch, 1, 12);
    const file = listTurnFiles(ch.rt.home, id).find((f) => f.stepRunId === stepRunId && f.turn > 1)?.file ?? '';
    const before = (await transcript({ sessionId: id, limit: 200 })).items;
    const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
    const later = JSON.stringify({ ts: 1, item: { type: 'loai_moi', text: 'nội dung riêng' } });
    fs.writeFileSync(file, `${lines.flatMap((l) => [later, l]).join('\n')}\n`);
    const logged: string[] = [];
    ch.rt.onError = (e) => void logged.push(String(e));

    const whole = SessionTranscriptOutputSchema.parse(await transcript({ sessionId: id, limit: 200 }));
    expect(whole.items.map((e) => e.item)).toEqual(before.map((e) => e.item));
    // `id` đánh theo số dòng trước khi lọc: mỗi mục đã biết đứng sau một mục lạ nên dòng n thành 2n + 1.
    const turnOf = (items: readonly TranscriptEntry[]) => items.map((e) => e.id.split('-').map(Number)).filter(([, turn = 0]) => turn > 1).map(([, , line = 0]) => line);
    expect(turnOf(whole.items)).toEqual(turnOf(before).map((n) => 2 * n + 1));
    expect(logged).toEqual([expect.stringContaining(`bỏ qua ${lines.length} mục`)]);
    expect(logged.join()).not.toContain('nội dung riêng');

    const all: TranscriptEntry[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<TranscriptEntry> = await transcript({ sessionId: id, limit: 5, ...(cursor ? { cursor } : {}) });
      all.unshift(...page.items);
      cursor = page.nextCursor;
    } while (cursor && all.length <= whole.items.length);
    expect(all).toEqual(whole.items);
  });

  it.each([{ type: 'text' }, { text: 'không có loại' }, null])('T-03-42: mục sai khuôn (%j) → vẫn báo lỗi như trước, không bỏ qua', async (item) => {
    ch = chatHarness();
    const { id } = await chatWithTranscript(ch, 1, 2);
    fs.appendFileSync(listTurnFiles(ch.rt.home, id).at(-1)?.file ?? '', `${JSON.stringify({ ts: 1, item })}\n`);
    const read = async () => SessionTranscriptOutputSchema.parse(await transcript({ sessionId: id }));
    await expect(read()).rejects.toThrow();
  });

  it('session.transcript lọc theo stepRunId', async () => {
    ch = chatHarness();
    const { id, stepRunId } = await chatWithTranscript(ch, 1, 3);
    const p = await transcript({ sessionId: id, stepRunId });
    expect(p.items.every((e) => e.stepRunId === stepRunId)).toBe(true);
    expect((await transcript({ sessionId: id, stepRunId: '01JF0000000000000000000ZZZ' })).items).toEqual([]);
  });

  it('session.events order desc: trang đầu là event mới nhất, trang sau cũ hơn, đủ và không trùng; cursor sai → invalid_input', async () => {
    ch = chatHarness();
    const { id } = await chatWithTranscript(ch, 1, 1);
    bulkEvents(ch, id, 250);
    const asc: number[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<DomainEventView> = await events({ sessionId: id, limit: 500, ...(cursor ? { cursor } : {}) });
      asc.push(...page.items.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor);
    const desc: number[] = [];
    let pages = 0;
    do {
      const page: Page<DomainEventView> = await events({ sessionId: id, order: 'desc', limit: 100, ...(cursor ? { cursor } : {}) });
      expect(page.items.length).toBeLessThanOrEqual(100);
      desc.push(...page.items.map((e) => e.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(Math.ceil(asc.length / 100));
    expect(desc).toEqual([...asc].reverse());
    const latest = await events({ sessionId: id, order: 'desc', limit: 1 });
    expect(latest.items[0]?.id).toBe(asc.at(-1));
    expect(latest.nextCursor).toBe(String(asc.at(-1)));
    await expect(events({ sessionId: id, order: 'desc', cursor: 'abc' })).rejects.toMatchObject({ error: { code: 'invalid_input' } });
  });
});
