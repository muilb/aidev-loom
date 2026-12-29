// T-03-04: `session.get`, `session.transcript` (trang ≤ 200, mới nhất trước, cursor đi lùi), `session.events` (INV-11).
import fs from 'node:fs';
import path from 'node:path';
import type { DomainEventView, SessionDetail, TranscriptEntry } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { latestStepRun } from '../src/runner/index.ts';
import { transcriptFile } from '../src/runner/transcript.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

type Page<T> = { items: T[]; nextCursor: string | null };
const transcript = (input: Record<string, unknown>) => ch.call<Page<TranscriptEntry>>('session.transcript', input);
const events = (input: Record<string, unknown>) => ch.call<Page<DomainEventView>>('session.events', input);

/** Chat thật một lượt, rồi ghi thêm `turns` lượt × `per` mục transcript cho step run chat. */
async function chatWithTranscript(turns: number, per: number): Promise<{ id: string; stepRunId: string }> {
  const s = await ch.create('xin chào');
  await ch.settle();
  const sr = latestStepRun(ch.db, s.id, 'chat');
  if (!sr) throw new Error('không có step run');
  // Một lần ghi mỗi tệp lượt (đúng định dạng dòng `{ts, item}` của writer): 10 000 lần append riêng chậm trên Windows.
  for (let t = 2; t <= turns + 1; t++) {
    const file = transcriptFile(ch.rt.home, s.id, sr.id, t);
    const lines = Array.from({ length: per }, (_, i) => JSON.stringify({ ts: 1000 * t + i, item: { type: 'text', text: `t${t}-${i}` } }));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  }
  return { id: s.id, stepRunId: sr.id };
}

/** Thêm `n` event miền cho session (ghi thẳng bảng chỉ-ghi-thêm; query chỉ đọc). */
function bulkEvents(sessionId: string, n: number): void {
  const ins = ch.db.prepare(
    `INSERT INTO events (ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (?, ?, 'agent_turn', 'agent:assistant', '{}', 'k', 'x', 'x', 'x')`,
  );
  ch.db.tx(() => {
    for (let i = 0; i < n; i++) ins.run(i, sessionId);
  });
}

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
    const { id } = await chatWithTranscript(30, 17);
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

  it('session.transcript lọc theo stepRunId', async () => {
    ch = chatHarness();
    const { id, stepRunId } = await chatWithTranscript(1, 3);
    const p = await transcript({ sessionId: id, stepRunId });
    expect(p.items.every((e) => e.stepRunId === stepRunId)).toBe(true);
    expect((await transcript({ sessionId: id, stepRunId: '01JF0000000000000000000ZZZ' })).items).toEqual([]);
  });

  it('session.events order desc: trang đầu là event mới nhất, trang sau cũ hơn, đủ và không trùng; cursor sai → invalid_input', async () => {
    ch = chatHarness();
    const { id } = await chatWithTranscript(1, 1);
    bulkEvents(id, 250);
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

  it('NFR-01, INV-11: session 10 000 event → trang đầu event + transcript < 500 ms, mỗi trang ≤ 500, phân trang theo id', async () => {
    ch = chatHarness();
    const { id } = await chatWithTranscript(50, 200);
    bulkEvents(id, 10_000);
    const t0 = performance.now();
    const [d, tr, ev] = await Promise.all([
      ch.call<SessionDetail>('session.get', { sessionId: id }),
      transcript({ sessionId: id }),
      events({ sessionId: id, limit: 500 }),
    ]);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(d.id).toBe(id);
    expect(tr.items).toHaveLength(100);
    expect(ev.items).toHaveLength(500);
    expect(ev.items[0]?.type).toBe('session_created');
    const next = await events({ sessionId: id, limit: 500, cursor: ev.nextCursor });
    expect(next.items[0]?.id).toBeGreaterThan(ev.items.at(-1)?.id ?? Infinity);
    await expect(events({ sessionId: id, cursor: 'abc' })).rejects.toMatchObject({ error: { code: 'invalid_input' } });
  }, 30_000); // dựng 10 000 event + 10 000 mục transcript tốn vài giây trên máy tải nặng; ngưỡng đo NFR-01 vẫn 500 ms
});
