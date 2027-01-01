// `memory.lessons.group` (F15 R38, R41): nơi duy nhất ghi nhớ tạm tới được một agent, và chỉ khi người dùng bấm. Không đổi ghi nhớ nào.
import { type AgentChoice, type AgentErrorCode, ApiFailure, apiError, type JSONSchema, type MemoryNote, type Usage4 } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createNoteStore } from '@aidev/service-memory-notes';
import { groupRuns } from './runs.ts';
import { GROUP_SCHEMA, GROUP_SYSTEM, groupPrompt, readGroups } from './prompt.ts';

export interface AssistQuestion { system: string; prompt: string; schema: JSONSchema; signal: AbortSignal }
/** Kết quả một lượt AI. `usage` có cả khi lượt lỗi: token đã tốn vẫn phải ghi. */
export interface AssistAnswer {
  usage: Usage4;
  structured?: unknown;
  error?: AgentErrorCode;
}
export interface AssistPorts {
  /** AI đầu tiên dùng được của vai trò `assistant` ở project; null = không có. Chưa tốn token. */
  agent(projectId: string): Promise<AgentChoice | null>;
  /** Một lượt, không tool, không thuộc session nào. */
  ask(agent: AgentChoice, q: AssistQuestion): Promise<AssistAnswer>;
}

const conflict = (message: string, reason: string, details?: Record<string, string>): ApiFailure =>
  new ApiFailure(apiError('conflict', message, { reason, ...(details ? { details } : {}) }));

/** Đăng ký lệnh; trả hàm dừng: lượt đang chạy bị ngắt. */
export function registerMemoryAssistHandlers(router: KernelRouter, { agent: pick, ask }: AssistPorts): () => void {
  const store = createNoteStore(router.services);
  const runs = groupRuns(router.services);
  const running = new Map<string, AbortController>();
  const openNote = (projectId: string, id: string): MemoryNote => {
    const note = store.get(projectId, id);
    if (!note) throw new ApiFailure(apiError('not_found', `Không có ghi nhớ ${id}`));
    if (note.state !== 'open') throw conflict('Ghi nhớ đã được chọn hoặc đã bỏ', 'state');
    return note;
  };
  /** Trong lúc AI nghĩ có người sửa hay chốt ghi nhớ này. */
  const moved = (projectId: string, note: MemoryNote): boolean => {
    const now = store.get(projectId, note.id);
    return now === undefined || now.state !== 'open' || now.rev !== note.rev;
  };

  router.handle('memory.lessons.group', async ({ projectId, sprintId, noteIds, agent: shown }) => {
    if (sprintId !== undefined) throw new ApiFailure(apiError('unsupported', 'Chưa gom được ghi nhớ trên trạm', { reason: 'station_notes' }));
    const notes = noteIds.map((id) => openNote(projectId, id));
    if (running.has(projectId)) throw conflict('Đang gom nhóm cho project này', 'busy');
    const stop = new AbortController();
    running.set(projectId, stop);
    try {
      const agent = await pick(projectId);
      if (agent === null) throw conflict('Không có agent nào dùng được cho vai trò assistant', 'no_agent');
      if (shown && (shown.provider !== agent.provider || shown.model !== agent.model)) throw conflict('AI sẽ dùng đã khác với AI màn hình đã báo', 'agent_changed');
      const a = await ask(agent, { system: GROUP_SYSTEM, prompt: groupPrompt(notes), schema: GROUP_SCHEMA, signal: stop.signal });
      const groups = a.error === undefined ? readGroups(a.structured, notes) : null;
      const error = groups === null ? (a.error ?? 'schema') : null;
      runs.add({ projectId, ...agent, usage: a.usage, error });
      if (groups === null) throw conflict('AI không gom được nhóm', 'agent_failed', { code: error ?? 'schema' });
      const changed = new Set(notes.filter((n) => moved(projectId, n)).map((n) => n.id));
      return { groups: groups.filter((g) => !g.noteIds.some((id) => changed.has(id))), agent };
    } finally {
      running.delete(projectId);
    }
  });
  return () => running.forEach((c) => c.abort());
}
