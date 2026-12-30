// Session có nhiều event và transcript, dùng chung cho `session-queries.test.ts` và `session-queries.perf.test.ts`.
import fs from 'node:fs';
import path from 'node:path';
import { latestStepRun } from '../../src/runner/index.ts';
import { transcriptFile } from '../../src/runner/transcript.ts';
import type { ChatHarness } from './chat-harness.ts';

/** Chat thật một lượt, rồi ghi thêm `turns` lượt × `per` mục transcript cho step run chat. */
export async function chatWithTranscript(ch: ChatHarness, turns: number, per: number): Promise<{ id: string; stepRunId: string }> {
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
export function bulkEvents(ch: ChatHarness, sessionId: string, n: number): void {
  const ins = ch.db.prepare(
    `INSERT INTO events (ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (?, ?, 'agent_turn', 'agent:assistant', '{}', 'k', 'x', 'x', 'x')`,
  );
  ch.db.tx(() => {
    for (let i = 0; i < n; i++) ins.run(i, sessionId);
  });
}
