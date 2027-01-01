// "Nhờ AI gom nhóm" (F15 R38, R41; T-15-44): chỉ chạy khi người dùng bấm, và chỉ gửi cho đúng AI mà màn hình đã nói. Dùng chung cho tab Ghi nhớ
// tạm và màn Đóng sprint. Kết quả là gợi ý: hook này không đổi ghi nhớ nào.
import { MEMORY_NOTE_LIMITS, type ApiOutput, type MemoryNoteContent } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import type { Pick, PickNote } from './lesson-pick.ts';

export type GroupError = { kind: 'busy' | 'noAgent' | 'agentChanged' | 'closing' | 'notes' | 'auth' | 'quota' | 'rateLimited' | 'model' | 'timeout' | 'badAnswer' | 'other'; code: string };
/** Một nhóm AI gợi ý. `undo`: đã nhận, và những gì cần để tách ra như cũ. */
export interface NoteGroup {
  noteIds: readonly string[];
  content: MemoryNoteContent;
  undo?: { target: string; rev: number; before: MemoryNoteContent; pick: Pick };
}
/** `total`: số nhóm AI trả về, kể cả nhóm người dùng đã bỏ qua. `revs`: bản của từng ghi nhớ lúc gửi; khác đi thì gợi ý không còn đúng. */
export type Grouping = { at: 'idle' | 'running' | 'stopped' } | { at: 'failed'; error: GroupError } | { at: 'done'; total: number; groups: readonly NoteGroup[]; revs: ReadonlyMap<string, number> };

const REASONS: Readonly<Record<string, GroupError['kind']>> = { busy: 'busy', no_agent: 'noAgent', agent_changed: 'agentChanged', closing: 'closing', state: 'notes' };
const CODES: Readonly<Record<string, GroupError['kind']>> = {
  auth: 'auth', quota: 'quota', rate_limited: 'rateLimited', model_unavailable: 'model', timeout: 'timeout', schema: 'badAnswer', tool_used: 'badAnswer', max_turns: 'badAnswer',
};

export function groupError(err: unknown): GroupError {
  const { code, reason, details } = toApiError(err);
  if (reason === 'agent_failed') {
    const why = typeof details?.['code'] === 'string' ? details['code'] : code;
    return { kind: CODES[why] ?? 'other', code: why };
  }
  return { kind: (code === 'not_found' ? 'notes' : REASONS[reason ?? '']) ?? 'other', code: reason ?? code };
}

type Agent = ApiOutput<'memory.lessons.group'>['agent'];

/** `enabled`: màn đang chọn bài học. */
export function useGrouping(projectId: string, enabled: boolean, sprintId?: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [state, setState] = useState<Grouping>({ at: 'idle' });
  /** Lượt đang chờ; lượt cũ về muộn thì bỏ. */
  const turn = useRef(0);
  const running = useRef(false);
  const key = ['agents.resolve', { projectId }];
  const q = useQuery({ queryKey: key, queryFn: () => engine.call('agents.resolve', { projectId }), enabled });
  const role = q.data?.roles.find((r) => r.role === 'assistant');
  const agent: Agent | null | undefined = q.data && (role?.selected ? { provider: role.selected.provider, model: role.selected.model } : null);

  const ask = async (notes: readonly PickNote[]) => {
    if (!agent || running.current) return;
    const mine = ++turn.current;
    const sent = notes.slice(0, MEMORY_NOTE_LIMITS.lessons).map((n) => n.note);
    running.current = true;
    setState({ at: 'running' });
    let next: Grouping;
    try {
      const out = await engine.call('memory.lessons.group', { projectId, ...(sprintId === undefined ? {} : { sprintId }), noteIds: sent.map((n) => n.id), agent });
      next = { at: 'done', total: out.groups.length, groups: out.groups, revs: new Map(sent.map((n) => [n.id, n.rev])) };
    } catch (err) {
      const { reason } = toApiError(err);
      next = reason === 'stopped' ? { at: 'stopped' } : { at: 'failed', error: groupError(err) };
      // Nói lại đúng AI rồi người dùng bấm lần nữa.
      if (reason === 'agent_changed' || reason === 'no_agent') void qc.invalidateQueries({ queryKey: key });
    }
    if (mine !== turn.current) return;
    running.current = false;
    setState(next);
  };
  /** Lượt dừng hẳn khi lệnh `group` trả về; dừng hỏng thì lượt vẫn chạy và vẫn có kết quả. */
  const stop = () => void engine.call('memory.lessons.groupStop', { projectId }).catch(() => undefined);
  const drop = () => {
    turn.current += 1;
    if (running.current) stop();
    running.current = false;
  };
  // Rời màn thì không còn ai xem kết quả: dừng để khỏi tốn token.
  const leave = useRef(drop);
  useEffect(() => void (leave.current = drop));
  useEffect(() => {
    return () => leave.current();
  }, []);

  return {
    state, agent, agentError: q.isError ? toApiError(q.error).code : null,
    retryAgent: () => void q.refetch(),
    ask: (notes: readonly PickNote[]) => void ask(notes),
    stop,
    clear: () => (drop(), setState({ at: 'idle' })),
    /** Đổi hoặc bỏ một gợi ý (null). */
    put: (group: NoteGroup, next: NoteGroup | null) =>
      setState((s) => (s.at === 'done' ? { ...s, groups: s.groups.flatMap((g) => (g !== group ? [g] : next ? [next] : [])) } : s)),
  };
}
export type GroupingApi = ReturnType<typeof useGrouping>;

/** Gợi ý còn dùng được: đã nhận, hoặc mọi ghi nhớ trong đó vẫn còn để chọn, chưa nằm trong cái khác và chưa đổi chữ từ lúc gửi. */
export function liveGroups(state: Grouping, notes: readonly PickNote[], inside: ReadonlySet<string>): { groups: NoteGroup[]; gone: number } {
  if (state.at !== 'done') return { groups: [], gone: 0 };
  const free = new Set(notes.filter(({ note }) => note.state === 'open' && !inside.has(note.id) && state.revs.get(note.id) === note.rev).map((n) => n.note.id));
  const groups = state.groups.filter((g) => g.undo !== undefined || g.noteIds.every((id) => free.has(id)));
  return { groups, gone: state.groups.length - groups.length };
}
