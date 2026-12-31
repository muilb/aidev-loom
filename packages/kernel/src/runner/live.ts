// Phần "đang diễn ra" của session mà client mở lại cần (F03 R4d, 02 §11 `live`; T-04-36): chữ dở của lượt đang chạy và
// tin chat đã gửi mà lượt chưa mở. Chỉ ở bộ nhớ của engine (một sổ cho mỗi runtime, như `turnQueueOf`): KHÔNG ghi
// transcript, `events`, DB hay log. Engine khởi động lại → sổ rỗng: không còn khối nào đang viết, tin xếp hàng đọc lại từ DB.
import { redactSecrets, type QueuedInput, type SessionLive } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import type { SessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import { messageRefs } from './attachments.ts';
import type { PartialTextStream } from './partial.ts';
import { chatState, latestStepRun } from './step-runs.ts';

interface Live {
  /** Chữ dở của lượt agent đang chạy; nhiều lượt cùng lúc (`review` song song) thì của lượt mở sau cùng. */
  partial: PartialTextStream | null;
  /** Step run mà tin `pendingInput` đã được mở lượt (mục `user` đã ghi); tin mới (`input.submit`) đặt lại null. */
  inputOpened: string | null;
}

const books = new WeakMap<KernelRuntime, Map<string, Live>>();

function bookOf(rt: KernelRuntime): Map<string, Live> {
  let b = books.get(rt);
  if (!b) books.set(rt, (b = new Map()));
  return b;
}

/** Đổi phần của session trong sổ; hết gì để nhớ thì bỏ hẳn khoá. */
function update(rt: KernelRuntime, sessionId: string, patch: Partial<Live>): void {
  const b = bookOf(rt);
  const next = { partial: null, inputOpened: null, ...b.get(sessionId), ...patch };
  if (next.partial === null && next.inputOpened === null) b.delete(sessionId);
  else b.set(sessionId, next);
}

/**
 * Lượt agent đang chạy (`run` = stream của lượt, gọi `finish()` trước khi trả): chữ dở của lượt là chữ dở của session tới
 * khi lượt hết. `inputOf` = step run có tin `pendingInput` vừa được mở lượt (mục `user` đã ghi, nơi gọi đã làm đồng bộ
 * trước đó) → thôi trả tin đó; null = lượt không mang tin chat.
 */
export async function liveTurn<T>(rt: KernelRuntime, sessionId: string, partial: PartialTextStream, inputOf: string | null, run: () => Promise<T>): Promise<T> {
  update(rt, sessionId, { partial, ...(inputOf !== null ? { inputOpened: inputOf } : {}) });
  try {
    return await run();
  } finally {
    if (bookOf(rt).get(sessionId)?.partial === partial) update(rt, sessionId, { partial: null });
  }
}

/** `input.submit`: có tin mới, lượt của nó chưa mở. */
export function inputQueued(rt: KernelRuntime, sessionId: string): void {
  update(rt, sessionId, { inputOpened: null });
}

/** Tin chat chưa chạy: session xếp hàng / đang chạy mà lượt của tin chưa mở. Chữ đã che như mục `user` (INV-12). */
function queuedInput(services: KernelServices, rt: KernelRuntime, row: SessionRow): QueuedInput | null {
  if ((row.state !== 'queued' && row.state !== 'running') || row.currentStepId === null) return null;
  const sr = latestStepRun(services.db, row.id, row.currentStepId);
  // `pendingInput` chỉ do `input.submit` ghi, và chỉ cho bước `loop: input`.
  const chat = sr?.state === 'running' ? chatState(sr) : null;
  if (!sr || !chat || chat.pendingInput === null || bookOf(rt).get(row.id)?.inputOpened === sr.id) return null;
  return { stepRunId: sr.id, text: redactSecrets(chat.pendingInput), ...messageRefs(rt, { sessionId: row.id, messageNo: chat.messageNo }) };
}

/** `live` của trang mới nhất (`session.transcript`), lọc theo `stepRunId` như các mục. */
export function sessionLive(services: KernelServices, rt: KernelRuntime, row: SessionRow, stepRunId?: string): SessionLive {
  const partial = bookOf(rt).get(row.id)?.partial?.snapshot() ?? null;
  const input = queuedInput(services, rt, row);
  const mine = <T extends { stepRunId: string }>(v: T | null): T | null => (v && (stepRunId === undefined || v.stepRunId === stepRunId) ? v : null);
  return { partial: mine(partial), queuedInput: mine(input) };
}
