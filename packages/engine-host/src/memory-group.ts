// Nối "Nhờ AI gom nhóm" (F15 R38, R41; T-15-40): chọn AI như vai trò `assistant` của project, chạy một lượt ngoài mọi session.
import fs from 'node:fs';
import path from 'node:path';
import { type HandlerRegistrar, type KernelRouter, STRUCTURED_OUTPUT_TOOL } from '@aidev/kernel';
import { type AgentServices, loadProjectLayer, oneTurn, type ProjectAgentConfig, requireProviders, resolveAgent } from '@aidev/service-agents';
import { registerMemoryAssistHandlers } from '@aidev/service-memory-assist';
import type { NoteStation } from '@aidev/service-memory-notes';
import { createSettingsStore } from '@aidev/service-settings';

export interface MemoryGroupDeps {
  home: string;
  agents(r: Pick<KernelRouter, 'services'>): ProjectAgentConfig;
  onError?: ((err: unknown) => void) | undefined;
  onClose?: ((stop: () => void) => void) | undefined;
  station?: (() => NoteStation | null) | undefined;
}

const TIMEOUT_MIN = 5;
/** Một lượt hỏi đáp: trả lời đúng khuôn có thể tính thêm một lượt nhỏ của SDK. */
const MAX_TURNS = 3;

export function memoryGroupRegistrar({ home, agents, onError = () => {}, onClose, station }: MemoryGroupDeps): HandlerRegistrar {
  return (r) => {
    const services = r.services as AgentServices;
    const stop = registerMemoryAssistHandlers(r, {
      station,
      async agent(projectId) {
        const registry = requireProviders(services);
        const settings = createSettingsStore(services).get();
        const project = await loadProjectLayer(agents(r), { settings, registry }, projectId);
        const { agent } = await resolveAgent('assistant', { registry, settings, project });
        return agent && { provider: agent.provider, model: agent.model };
      },
      async ask({ provider: id, model }, { system, prompt, schema, signal }) {
        const provider = requireProviders(services).get(id);
        if (!provider) throw new Error(`chưa có provider ${id}`);
        // Thư mục riêng cho lượt này, trống, xoá ngay khi xong.
        const cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(home, 'memory-group-')));
        // Chỉ nhận câu trả lời theo khuôn: AI gọi tool nào khác thì dừng lượt và bỏ kết quả, kể cả provider không hỏi `toolGuard`.
        const answerOnly = new AbortController();
        const isAnswer = (tool: string): boolean => tool === STRUCTURED_OUTPUT_TOOL;
        try {
          const turn = await oneTurn(provider, {
            cwd, prompt, systemAppend: system, model, profile: 'none', outputSchema: schema, limits: { maxTurns: MAX_TURNS, timeoutMin: TIMEOUT_MIN },
            toolGuard: ({ tool }) => Promise.resolve(isAnswer(tool) ? { decision: 'pass' } : { decision: 'deny', rule: 'profile', reason: 'Lượt này không có tool' }),
          }, { timeoutMs: TIMEOUT_MIN * 60_000, now: services.now, onError, signal: AbortSignal.any([signal, answerOnly.signal]),
            onEvent: (e) => void ((e.type === 'tool_call' || e.type === 'tool_blocked') && !isAnswer(e.name) && answerOnly.abort()),
          });
          if (answerOnly.signal.aborted) return { usage: turn.usage, error: 'tool_used' };
          if (turn.ok) return { usage: turn.usage, structured: turn.structured };
          if (turn.code !== 'aborted') onError(new Error(`gom nhóm ghi nhớ: ${turn.code}`));
          return { usage: turn.usage, error: turn.code };
        } finally {
          await fs.promises.rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(onError);
        }
      },
    });
    onClose?.(stop);
  };
}
