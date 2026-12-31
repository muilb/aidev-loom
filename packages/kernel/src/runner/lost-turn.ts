// Lượt bị ngắt khi engine chết giữa chừng (T-06-60): lượt chỉ vào `agent_turns` lúc kết thúc, nên engine bị giết hay app đóng lúc
// lượt đang chạy thì DB không có dòng của nó. Transcript ghi từng event ngay khi tới, đủ để dựng lại phần đã biết: agent,
// lúc bắt đầu, event cuối cùng, token của các lần gọi model đã báo. Không đoán phần còn lại.
import path from 'node:path';
import { type AgentChoice, type AgentEvent, type Db, isAgentStep } from '@aidev/contracts';
import { requireSessionRow } from '../session/repo.ts';
import { reviewStepOf } from './agent-fallback.ts';
import { readSnapshot, type Snapshot } from './snapshot.ts';
import type { StepRunRow } from './step-runs.ts';
import { listTurnFiles, readTurn, type TranscriptItem, type TurnFile } from './transcript.ts';
import { openedSession, type TurnRecord } from './turn-record.ts';
import { callUsage } from './turn-usage.ts';

const isAgentEvent = (item: TranscriptItem): item is AgentEvent => item.type !== 'turn' && item.type !== 'user';

/** Các tệp lượt của step run `sr` chưa có dòng nào trong `agent_turns`, theo số lượt. Bước `review` song song có thể để lại nhiều tệp, và lượt mở trước có thể xong sau. */
export function lostTurnFiles(db: Db, home: string, sr: StepRunRow): TurnFile[] {
  const saved = db.prepare('SELECT transcript_path AS p FROM agent_turns WHERE step_run_id = ?').all<{ p: string }>(sr.id);
  const recorded = new Set(saved.map((r) => path.basename(r.p)));
  return listTurnFiles(home, sr.sessionId).filter((f) => f.stepRunId === sr.id && !recorded.has(path.basename(f.file, '.gz')));
}

/** Vai trò của lượt như gateway ghi. Bước `review`: lượt không ghi khoá reviewer, nên tìm theo agent đã chạy (chính hoặc dự phòng); vai trò gốc `reviewer` khi không rõ. */
function turnRole(snapshot: Snapshot, stepId: string, ran: AgentChoice): string | null {
  const step = snapshot.workflow.steps.find((s) => s.id === stepId);
  if (!step) return null;
  if (isAgentStep(step)) return step.with.role;
  if (step.uses !== 'review') return null;
  const reviewers = Object.entries(snapshot.agents).filter(([key]) => reviewStepOf(key) === stepId).map(([, r]) => r);
  return reviewers.find((r) => [r.ref, ...r.rest].some((a) => a.provider === ran.provider && a.model === ran.model))?.role ?? 'reviewer';
}

/**
 * Dựng lại một lượt từ tệp của nó; tệp chưa có gì dùng được → null. Usage = tổng các `call` như mọi lượt lỗi không dùng được
 * `session_total` (02 §5); `endedAt` = event cuối cùng, không phải lúc mở lại app.
 */
export function readLostTurn(db: Db, home: string, sr: StepRunRow, f: TurnFile): TurnRecord | null {
  const all = readTurn(f);
  // Bản app trước T-06-60 chạy lại lượt bị ngắt vào cùng tệp: chỉ lấy lần mở cuối.
  const entries = all.slice(Math.max(0, all.findLastIndex((e) => e.item.type === 'turn')));
  const [first, last] = [entries[0], entries.at(-1)];
  if (first?.item.type !== 'turn' || !last) return null;
  const role = turnRole(readSnapshot(db, requireSessionRow(db, sr.sessionId).snapshot), sr.stepId, first.item.agent);
  if (role === null) return null;
  const events = entries.map((e) => e.item).filter(isAgentEvent);
  return {
    sessionId: sr.sessionId, stepRunId: sr.id, turn: f.turn, role, agent: first.item.agent, sdkSessionId: openedSession(events), usage: callUsage(events),
    compactions: events.filter((e) => e.type === 'compacted').length, transcriptPath: path.relative(home, f.file),
    startedAt: first.ts, endedAt: last.ts, errorCode: events.findLast((e) => e.type === 'error')?.code ?? 'aborted',
  };
}
