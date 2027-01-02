// `memory.lessons.group` (F15 R38, R41): nơi duy nhất ghi nhớ tạm tới được một agent, và chỉ khi người dùng bấm. Không đổi ghi nhớ nào.
import { type AgentChoice, ApiFailure, apiError, type JSONSchema, type MemoryNote, type Usage4 } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createNoteStore, fromStation, type NoteStation } from '@aidev/service-memory-notes';
import { type AssistError, groupRuns } from './runs.ts';
import { GROUP_SCHEMA, GROUP_SYSTEM, groupPrompt, readGroups } from './prompt.ts';

export interface AssistQuestion { system: string; prompt: string; schema: JSONSchema; signal: AbortSignal }
/** Kết quả một lượt AI. `usage` có cả khi lượt lỗi: token đã tốn vẫn phải ghi. */
export interface AssistAnswer {
  usage: Usage4;
  structured?: unknown;
  error?: AssistError;
}
export interface AssistPorts {
  /** AI đầu tiên dùng được của vai trò `assistant` ở project; null = không có. Chưa tốn token. */
  agent(projectId: string): Promise<AgentChoice | null>;
  /** Một lượt, chỉ nhận câu trả lời theo khuôn, không thuộc session nào. */
  ask(agent: AgentChoice, q: AssistQuestion): Promise<AssistAnswer>;
  /** Hỏi lúc dùng; null = máy không có phần nối trạm. */
  station?: (() => NoteStation | null) | undefined;
}

const conflict = (message: string, reason: string, details?: Record<string, string>): ApiFailure =>
  new ApiFailure(apiError('conflict', message, { reason, ...(details ? { details } : {}) }));

/** Đăng ký lệnh; trả hàm dừng: lượt đang chạy bị ngắt. */
export function registerMemoryAssistHandlers(router: KernelRouter, { agent: pick, ask, station = () => null }: AssistPorts): () => void {
  const store = createNoteStore(router.services);
  const runs = groupRuns(router.services);
  const running = new Map<string, AbortController>();
  let closed = false;
  const stopped = () => (closed ? conflict('App đang đóng', 'closing') : conflict('Đã dừng gom nhóm', 'stopped'));
  /** Bản lúc này của các ghi nhớ: ở máy này, hoặc của một sprint trên trạm. */
  async function read(projectId: string, sprintId: string | undefined, ids: readonly string[]): Promise<(MemoryNote | undefined)[]> {
    if (sprintId === undefined) return ids.map((id) => store.get(projectId, id));
    const s = station();
    if (s === null) throw conflict('Máy này chưa nối trạm', 'not_joined');
    const { notes } = await s.lessons.sprint(projectId, sprintId);
    return ids.map((id) => notes.filter((n) => n.id === id).map((n) => fromStation(projectId, n))[0]);
  }
  const needOpen = (note: MemoryNote | undefined, i: number, ids: readonly string[]): MemoryNote => {
    if (!note) throw new ApiFailure(apiError('not_found', `Không có ghi nhớ ${ids[i] ?? ''}`));
    if (note.state !== 'open') throw conflict('Ghi nhớ đã được chọn hoặc đã bỏ', 'state');
    return note;
  };

  router.handle('memory.lessons.group', async ({ projectId, sprintId, noteIds, agent: shown }) => {
    if (running.has(projectId)) throw conflict('Đang gom nhóm cho project này', 'busy');
    const stop = new AbortController();
    running.set(projectId, stop);
    try {
      const notes = (await read(projectId, sprintId, noteIds)).map((n, i) => needOpen(n, i, noteIds));
      const agent = await pick(projectId);
      if (agent === null) throw conflict('Không có agent nào dùng được cho vai trò assistant', 'no_agent');
      if (stop.signal.aborted) throw stopped();
      if (shown.provider !== agent.provider || shown.model !== agent.model) throw conflict('AI sẽ dùng đã khác với AI màn hình đã báo', 'agent_changed');
      const a = await ask(agent, { system: GROUP_SYSTEM, prompt: groupPrompt(notes), schema: GROUP_SCHEMA, signal: stop.signal });
      // Kho đã đóng: token của lượt này không ghi được nữa.
      if (closed) throw stopped();
      const halted = stop.signal.aborted;
      const groups = !halted && a.error === undefined ? readGroups(a.structured, notes) : null;
      const error = groups === null ? (halted ? 'aborted' : (a.error ?? 'schema')) : null;
      runs.add({ projectId, ...agent, usage: a.usage, error });
      if (halted) throw stopped();
      if (groups === null) throw conflict('AI không gom được nhóm', 'agent_failed', { code: error ?? 'schema' });
      // Trong lúc AI nghĩ có người sửa hay chốt ghi nhớ nào thì bỏ nhóm có nó.
      // Không hỏi lại được trạm thì vẫn trả gợi ý: lúc chốt trạm so số bản của từng ghi nhớ.
      const now = await read(projectId, sprintId, noteIds).catch((err: unknown) => (sprintId === undefined ? Promise.reject(err as Error) : notes));
      const changed = new Set(notes.filter((n, i) => now[i]?.state !== 'open' || now[i].rev !== n.rev).map((n) => n.id));
      return { groups: groups.filter((g) => !g.noteIds.some((id) => changed.has(id))), agent };
    } catch (err) {
      // Đóng app lúc còn đang chọn AI: kho đóng trước nên lỗi gốc không nói đúng chuyện.
      throw closed ? stopped() : err;
    } finally {
      running.delete(projectId);
    }
  });
  router.handle('memory.lessons.groupStop', ({ projectId }) => {
    const run = running.get(projectId);
    run?.abort();
    return { stopped: run !== undefined };
  });
  return () => {
    closed = true;
    running.forEach((c) => c.abort());
  };
}
