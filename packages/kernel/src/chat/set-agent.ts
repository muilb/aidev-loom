// `chat.setAgent` (F04 R6): đổi provider + model của chat, hiệu lực từ lượt sau, event `chat_agent_changed {from, to}`.
// Agent mới phải qua `resolveAgent` (02 §7.2, luồng B) như lúc tạo session — không dùng được → `validation_failed`
// + `agentErrors` (lý do). Cùng provider → lượt sau tiếp tục phiên SDK; khác provider → gateway mở phiên mới kèm
// trích đoạn + `chat_context_reset {reason: provider_changed}` (F04 R3).
import { ApiFailure, TERMINAL_STATES, agentSteps, apiError, type AgentChoice, type ApiParsedInput } from '@aidev/contracts';
import type { SessionEngine } from '../runner/engine.ts';
import { readSnapshot } from '../runner/snapshot.ts';
import { chatState, latestStepRun, writeChatState } from '../runner/step-runs.ts';
import type { KernelServices } from '../services.ts';
import { scopeRefusal, sessionReadScope } from '../session/read-scope.ts';
import { requireSessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';

function fail(code: 'conflict' | 'validation_failed', message: string, details: Record<string, unknown>): never {
  throw new ApiFailure(apiError(code, message, details));
}

/** Bước hội thoại của session + agent hiện tại của nó. */
function chatStep(services: KernelServices, sessionId: string) {
  const row = requireSessionRow(services.db, sessionId);
  if (TERMINAL_STATES.includes(row.state) && !(row.state === 'failed' && row.resumable === 1)) {
    fail('conflict', `chat ${row.id} đã kết thúc (${row.state})`, { reason: 'state' });
  }
  const snap = readSnapshot(services.db, row.snapshot);
  const step = agentSteps(snap.workflow).find((s) => s.loop === 'input');
  if (!step) fail('conflict', `session ${row.id} không phải chat`, { reason: 'not_chat' });
  const sr = latestStepRun(services.db, row.id, step.id);
  const role = step.with.role;
  const resolved = snap.agents[role];
  const current: AgentChoice | null = chatState(sr).agent ?? (resolved ? { provider: resolved.ref.provider, model: resolved.ref.model } : null);
  return { row, snap, sr, role, current };
}

export async function setChatAgent(engine: SessionEngine, services: KernelServices, rt: KernelRuntime, input: ApiParsedInput<'chat.setAgent'>) {
  const { row, snap, role } = chatStep(services, input.sessionId);
  const r = await rt.agents.resolve(role, { projectId: row.projectId, spec: { provider: input.provider, model: input.model } });
  if (!r.ok) fail('validation_failed', 'Agent không dùng được cho chat', { reason: 'agent_unavailable', agentErrors: { [role]: r.skipped } });
  const to: AgentChoice = { provider: r.ref.provider, model: r.ref.model };
  // Resolve theo cài đặt hiện tại, còn lượt sau theo phạm vi của session (chỉ siết, INV-04): lượt sẽ bị từ chối thì không đổi.
  const provider = rt.providers.get(to.provider);
  const refused = provider ? scopeRefusal(await sessionReadScope(rt, snap, row.projectId), provider.manifest) : `chưa có provider ${to.provider}`;
  if (refused) fail('validation_failed', refused, { reason: 'agent_unavailable', agentErrors: { [role]: [{ ref: to, reason: provider ? 'read_scope' : 'unknown_provider' }] } });
  services.events.transact((emit) => {
    // Đọc lại sau `await` (trạng thái có thể đã đổi trong lúc resolve).
    const { sr, current } = chatStep(services, input.sessionId);
    if (!sr) fail('conflict', 'chat chưa có lượt nào', { reason: 'state' });
    if (current && current.provider === to.provider && current.model === to.model) return;
    writeChatState(services.db, sr.id, { ...chatState(sr), agent: to });
    // `from` có thể null (chưa có agent); schema contracts chưa cho null → ép kiểu, chờ PR contracts (T-13-02, Cần Owner quyết).
    emit({ type: 'chat_agent_changed', actor: 'user', sessionId: row.id, payload: { from: current as AgentChoice, to } });
  });
  return { session: engine.detail(row.id) };
}
