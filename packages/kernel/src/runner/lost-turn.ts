// Lượt bị ngắt khi engine chết giữa chừng (T-06-60): lượt chỉ vào `agent_turns` lúc kết thúc, nên engine bị giết hay app đóng lúc
// lượt đang chạy thì DB không có dòng của nó. Transcript ghi từng event ngay khi tới, đủ để dựng lại phần đã biết: agent,
// lúc bắt đầu, event cuối cùng, token của các lần gọi model đã báo. Không đoán phần còn lại.
import fs from 'node:fs';
import path from 'node:path';
import { type AgentEvent, type Db, isAgentStep } from '@aidev/contracts';
import { requireSessionRow } from '../session/repo.ts';
import { readSnapshot } from './snapshot.ts';
import type { StepRunRow } from './step-runs.ts';
import { readTurn, transcriptFile, type TranscriptItem } from './transcript.ts';
import { nextTurn, type TurnRecord } from './turn-record.ts';
import { callUsage } from './turn-usage.ts';

const isAgentEvent = (item: TranscriptItem): item is AgentEvent => item.type !== 'turn' && item.type !== 'user';

/**
 * Lượt mà step run `sr` đã mở nhưng chưa ghi vào `agent_turns`; không có → null. Usage = tổng các `call` như mọi lượt lỗi không
 * dùng được `session_total` (02 §5); `endedAt` = event cuối cùng, không phải lúc mở lại app.
 */
export function readLostTurn(db: Db, home: string, sr: StepRunRow): TurnRecord | null {
  const turn = nextTurn(db, sr.id);
  const file = transcriptFile(home, sr.sessionId, sr.id, turn);
  if (!fs.existsSync(file)) return null;
  const step = readSnapshot(db, requireSessionRow(db, sr.sessionId).snapshot).workflow.steps.find((s) => s.id === sr.stepId);
  const all = readTurn({ stepRunId: sr.id, turn, file });
  // Bản app trước T-06-60 chạy lại lượt bị ngắt vào cùng tệp: chỉ lấy lần mở cuối.
  const entries = all.slice(Math.max(0, all.findLastIndex((e) => e.item.type === 'turn')));
  const [first, last] = [entries[0], entries.at(-1)];
  if (!step || !isAgentStep(step) || first?.item.type !== 'turn' || !last) return null;
  const events = entries.map((e) => e.item).filter(isAgentEvent);
  return {
    sessionId: sr.sessionId, stepRunId: sr.id, turn, role: step.with.role, agent: first.item.agent, sdkSessionId: null, usage: callUsage(events),
    compactions: events.filter((e) => e.type === 'compacted').length, transcriptPath: path.relative(home, file),
    startedAt: first.ts, endedAt: last.ts, errorCode: events.findLast((e) => e.type === 'error')?.code ?? 'aborted',
  };
}
