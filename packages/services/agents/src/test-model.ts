// `agent.testModel` (F12 R6, AC-12-33): gọi thử MỘT lượt thật, tốn token — UI hỏi xác nhận trước khi gửi.
// Không công cụ (`profile: none`), không lưu phiên (Codex vẫn ghi file phiên → xoá đúng file đó khi thử xong, F06 R17), 1 lượt, có hạn giờ. Không thuộc project nào nên theo phạm vi đọc cấp app:
// provider không ép được phạm vi đọc chỉ thử được khi app `unrestricted` (cùng luật với resolve, 02 §7.3, T-06-32).
import os from 'node:os';
import { type AgentErrorCode, type ApiOutput, redactSecrets } from '@aidev/contracts';
import { type KernelServices, type ProviderRegistry, scopeRefusal } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';
import { oneTurn } from './one-turn.ts';

export const TEST_MODEL_PROMPT = 'Reply with exactly: OK';
export const TEST_MODEL_TIMEOUT_MS = 60_000;

type Out = ApiOutput<'agent.testModel'>;

function failed(code: AgentErrorCode, message: string, latencyMs = 0, model: string | null = null): Out {
  return { ok: false, model, latencyMs, error: { code, message: redactSecrets(message).slice(0, 2000) }, usage: null };
}

export async function testModel(
  services: Pick<KernelServices, 'now' | 'db' | 'events'> & { providers?: ProviderRegistry },
  input: { provider: string; model: string },
  timeoutMs = TEST_MODEL_TIMEOUT_MS,
  onError: (err: unknown) => void = () => {},
): Promise<Out> {
  const registry = services.providers;
  const provider = registry?.get(input.provider);
  if (!registry || !provider) return failed('model_unavailable', `chưa có provider ${input.provider}`);
  const refused = scopeRefusal({ readScope: createSettingsStore(services).get().security.readScope }, provider.manifest);
  if (refused) return failed('model_unavailable', refused);
  // Model nhập tay có thể không có trong listModels(): vẫn gọi thử với id như đã nhập (đó là mục đích của nút này).
  const known = await registry.findModel(input.provider, input.model);
  const model = known?.id ?? input.model;
  const turn = await oneTurn(provider, { cwd: os.tmpdir(), prompt: TEST_MODEL_PROMPT, model, profile: 'none', limits: { maxTurns: 1, timeoutMin: 1 } }, { timeoutMs, now: services.now, onError });
  const usage = turn.spent ? { input: turn.usage.input, output: turn.usage.output } : null;
  return turn.ok ? { ok: true, model, latencyMs: turn.latencyMs, error: null, usage } : { ...failed(turn.code, turn.message, turn.latencyMs, model), usage };
}
