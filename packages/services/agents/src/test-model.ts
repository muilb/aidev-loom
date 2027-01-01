// `agent.testModel` (F12 R6, AC-12-33): gọi thử MỘT lượt thật, tốn token — UI hỏi xác nhận trước khi gửi.
// Không công cụ (`profile: none`), không lưu phiên (Codex vẫn ghi file phiên → xoá đúng file đó khi thử xong, F06 R17), 1 lượt, có hạn giờ. Không thuộc project nào nên theo phạm vi đọc cấp app:
// provider không ép được phạm vi đọc chỉ thử được khi app `unrestricted` (cùng luật với resolve, 02 §7.3, T-06-32).
import os from 'node:os';
import { type AgentErrorCode, type AgentProvider, type ApiOutput, redactSecrets } from '@aidev/contracts';
import { type KernelServices, type ProviderRegistry, scopeRefusal } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';

export const TEST_MODEL_PROMPT = 'Reply with exactly: OK';
export const TEST_MODEL_TIMEOUT_MS = 60_000;

type Out = ApiOutput<'agent.testModel'>;

function failed(code: AgentErrorCode, message: string, latencyMs = 0, model: string | null = null): Out {
  return { ok: false, model, latencyMs, error: { code, message: redactSecrets(message).slice(0, 2000) }, usage: null };
}

/** Xoá file phiên của lượt thử. Provider báo xoá hỏng bằng số đếm, không ném lỗi; không có file nào (Claude không lưu phiên) thì không phải lỗi. */
async function dropSession(p: AgentProvider, id: string): Promise<void> {
  if (!p.sessionFilesSize || !p.deleteSessionFiles || (await p.sessionFilesSize([id])).bytes === 0) return;
  if ((await p.deleteSessionFiles([id])).deleted === 0) throw new Error(`provider ${p.manifest.id} không xoá được file phiên của lượt thử model`);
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
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
  const started = services.now();
  let usage: Out['usage'] = null;
  let opened: string | undefined;
  try {
    for await (const e of provider.run({
      cwd: os.tmpdir(),
      prompt: TEST_MODEL_PROMPT,
      model,
      profile: 'none',
      persistSession: false,
      limits: { maxTurns: 1, timeoutMin: 1 },
      signal: ac.signal,
    })) {
      if (e.type === 'provider_session' || e.type === 'done') opened = e.sdkSessionId;
      if (e.type === 'usage') usage = { input: e.input, output: e.output };
      if (e.type === 'error') return { ...failed(e.code, e.message, services.now() - started, model), usage };
      if (e.type === 'done') return { ok: true, model, latencyMs: Math.max(0, services.now() - started), error: null, usage };
    }
    return { ...failed('internal', 'provider kết thúc lượt mà không có done / error', services.now() - started, model), usage };
  } catch (err) {
    const code: AgentErrorCode = ac.signal.aborted ? 'timeout' : 'internal';
    return { ...failed(code, err instanceof Error ? err.message : String(err), services.now() - started, model), usage };
  } finally {
    clearTimeout(timer);
    // Không chờ: lệnh xoá của Codex có thể chạy lâu, kết quả thử thì đã có.
    if (opened) void dropSession(provider, opened).catch(onError);
  }
}
