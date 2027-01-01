// @aidev/service-session-views (remote-changed) — `session.remoteChanged` (F10 R5): lần chạy `git.pr` mới nhất dừng vì `origin` lúc đẩy khác
// địa chỉ app đã ghi nhận, không đẩy gì. Đọc mã từ `step_runs.output_json` do bước ghi; màn hình hiện cách đi tiếp.
import { ApiFailure, GitPrRemoteChangedOutputSchema, apiError, type ApiOutput, type ApiParsedInput } from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';

const SQL = `SELECT s.state AS sessionState, s.state_reason AS sessionReason, r.id, r.step_id AS stepId, r.state, r.output_json AS out
  FROM sessions s LEFT JOIN step_runs r ON r.session_id = s.id WHERE s.id = ? ORDER BY r.rowid DESC LIMIT 1`;

interface Row { sessionState: string; sessionReason: string | null; id: string | null; stepId: string; state: string | null; out: string | null }

export function sessionRemoteChanged(services: KernelServices, input: ApiParsedInput<'session.remoteChanged'>): ApiOutput<'session.remoteChanged'> {
  const r = services.db.prepare(SQL).get<Row>(input.sessionId);
  if (!r) throw new ApiFailure(apiError('not_found', 'Không có session'));
  if (r.id === null || r.out === null || r.state !== 'failed' || r.sessionState !== 'failed' || r.sessionReason !== 'workspace_error') return null;
  let out: unknown;
  try {
    out = JSON.parse(r.out);
  } catch {
    return null;
  }
  return GitPrRemoteChangedOutputSchema.safeParse(out).success ? { stepRunId: r.id, stepId: r.stepId } : null;
}

export function registerRemoteChangedHandlers(router: KernelRouter): void {
  router.handle('session.remoteChanged', (input) => sessionRemoteChanged(router.services, input));
}
