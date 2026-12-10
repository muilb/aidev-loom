// `session.resume` (02 §2.5, F04 R9): session `failed` + `resumable` → `queued` (đi qua scheduler); `budget` chỉ tăng,
// ≤ trần app, ghi `budget_changed`. Chat chạm trần: "Tăng budget và tiếp tục" gọi lệnh này; lượt bị dừng không chạy
// lại — runner thấy bước hội thoại không có tin chờ nên đưa session về `waiting(input)`.
import { ApiFailure, apiError, type ApiParsedInput } from '@aidev/contracts';
import { applyBudget, raiseBudget, rowBudget } from '../budget/index.ts';
import type { KernelServices } from '../services.ts';
import { requireSessionRow } from './repo.ts';
import { transitionIn } from './transition.ts';

export function resumeSession(services: KernelServices, input: ApiParsedInput<'session.resume'>): void {
  services.events.transact((emit) => {
    const row = requireSessionRow(services.db, input.sessionId);
    if (row.state !== 'failed' || row.resumable !== 1) {
      throw new ApiFailure(apiError('conflict', `session ${row.id} không resume được (đang ${row.state})`, { reason: 'state' }));
    }
    // Phase 1 chỉ có chat (một bước): chạy lại từ bước trước và `note` cho bước agent là Phase 2.
    const unsupported: Record<string, string> = {};
    if (input.fromStepId !== undefined && input.fromStepId !== row.currentStepId) unsupported['fromStepId'] = 'unsupported';
    if (input.note !== undefined) unsupported['note'] = 'unsupported';
    if (Object.keys(unsupported).length > 0) {
      throw new ApiFailure(apiError('validation_failed', 'chưa hỗ trợ ở Phase 1', { fieldErrors: unsupported }));
    }
    if (input.budget) {
      const next = raiseBudget(rowBudget(row), input.budget);
      if (next) applyBudget(services, emit, row, next, row.stateReason === 'budget_exceeded' ? 'ask' : 'resume');
    }
    transitionIn(services, emit, row.id, 'queued', { actor: 'user', from: ['failed'], detail: { cause: 'resume' } });
  });
}
