// `input.submit` (F04 §6, R3): tin nhắn chat cho lượt sau. Session phải đang `waiting(input)`; tin nhắn lưu vào step
// run của bước hội thoại, session về `queued` (đi qua scheduler như mọi session, 02 §2.2) — cùng một transaction.
import { ApiFailure, apiError, type ApiParsedInput, type Db } from '@aidev/contracts';
import { requireSessionRow, type SessionRow } from '../session/repo.ts';
import { runtimeOf } from '../session/runtime.ts';
import { transitionIn } from '../session/transition.ts';
import type { SessionEngine } from './engine.ts';
import { attachTo } from './attachments.ts';
import { inputQueued } from './live.ts';
import { readSnapshot } from './snapshot.ts';
import { chatState, latestStepRun, type StepRunRow, writeChatState } from './step-runs.ts';

function conflict(message: string, reason: string): never {
  throw new ApiFailure(apiError('conflict', message, { reason }));
}

/** Session đang chờ tin nhắn và step run của bước hội thoại. */
function waitingChat(db: Db, sessionId: string): { row: SessionRow; sr: StepRunRow } {
  const row = requireSessionRow(db, sessionId);
  if (row.state !== 'waiting' || row.waitingFor !== 'input') conflict(`session ${row.id} không chờ tin nhắn (đang ${row.state})`, 'state');
  const step = readSnapshot(db, row.snapshot).workflow.steps.find((s) => s.id === row.currentStepId);
  const sr = step ? latestStepRun(db, row.id, step.id) : undefined;
  if (step?.loop !== 'input' || sr?.state !== 'running') conflict('bước hiện tại không nhận tin nhắn', 'not_input_step');
  return { row, sr };
}

export function submitInput(engine: SessionEngine, services: Parameters<typeof transitionIn>[0], parsed: ApiParsedInput<'input.submit'>) {
  // Dạng approval `{approvalId, values}` (Q-F09-2): `service-review` xử lý qua `ReviewPort.submit` (T-09-03); chưa nối → chưa hỗ trợ.
  if (!('sessionId' in parsed)) {
    const submit = runtimeOf(services)?.review?.submit;
    if (!submit) throw new ApiFailure(apiError('unsupported', 'input.submit dạng approval chưa được hỗ trợ', { reason: 'not_implemented' }));
    return { session: engine.detail(submit(parsed)) };
  }
  const input = parsed;
  const db = services.db;
  const rt = runtimeOf(services);
  const { row, sr } = waitingChat(db, input.sessionId);
  const messageNo = chatState(sr).messageNo + 1;
  // Kiểm trước khi chép file; từ đây tới transaction chạy đồng bộ nên trạng thái không đổi.
  attachTo(rt, input.attachments, { sessionId: row.id, messageNo }, (insertAttachments) => services.events.transact((emit) => {
    insertAttachments();
    writeChatState(db, sr.id, { ...chatState(sr), pendingInput: input.text, messageNo });
    transitionIn(services, emit, row.id, 'queued', { actor: 'user', from: ['waiting'], detail: { cause: 'input' } });
  }));
  if (rt) inputQueued(rt, input.sessionId);
  return { session: engine.detail(input.sessionId) };
}
