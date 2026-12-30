// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import type { DomainEventView, SessionDetail, TranscriptEntry } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { bulkEvents, chatWithTranscript } from './helpers/session-data.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

type Page<T> = { items: T[]; nextCursor: string | null };
const transcript = (input: Record<string, unknown>) => ch.call<Page<TranscriptEntry>>('session.transcript', input);
const events = (input: Record<string, unknown>) => ch.call<Page<DomainEventView>>('session.events', input);

describe('kernel — thời gian xem session (T-03-04)', () => {
  it('NFR-01, INV-11: session 10 000 event → trang đầu event + transcript < 500 ms, mỗi trang ≤ 500, phân trang theo id', async () => {
    ch = chatHarness();
    const { id } = await chatWithTranscript(ch, 50, 200);
    bulkEvents(ch, id, 10_000);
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
