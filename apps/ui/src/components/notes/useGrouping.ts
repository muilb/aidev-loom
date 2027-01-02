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
  undo?: { target: string; rev: number; /** Bản trước lúc nhận. */ from: number; before: MemoryNoteContent; pick: Pick };
}
/** `total`: số nhóm AI trả về, kể cả nhóm người dùng đã bỏ qua. `revs`: bản của từng ghi nhớ lúc gửi; khác đi thì gợi ý không còn đúng. */
export type Grouping = { at: 'idle' | 'running' | 'stopped' } | { at: 'failed'; error: GroupError } | { at: 'done'; total: number; groups: readonly NoteGroup[]; revs: ReadonlyMap<string, number> };

/** `kept`: nhóm đã nhận ở các lượt trước. Giữ tới lúc rời màn, để lượt sau xong, lỗi hay bị dừng thì vẫn lấy lại được chữ cũ. */
interface Suggestions {
  run: Grouping;
  kept: readonly NoteGroup[];
}
/** Kết quả của lần tách gần nhất, khi không chỉ là "chữ cũ trở lại". */
export type UndoNews = { at: 'kept' } | { at: 'failed'; code: string; text?: string | undefined } | null;

const accepted = (run: Grouping): readonly NoteGroup[] => (run.at === 'done' ? run.groups.filter((g) => g.undo !== undefined) : []);
/** Nhận xong lúc lượt khác đã chạy thì nhóm không còn trong `run`: vẫn phải giữ. */
function replace({ run, kept }: Suggestions, group: NoteGroup, next: NoteGroup | null): Suggestions {
  const swap = (gs: readonly NoteGroup[]) => gs.flatMap((g) => (g !== group ? [g] : next ? [next] : []));
  if (run.at === 'done' && run.groups.includes(group)) return { run: { ...run, groups: swap(run.groups) }, kept };
  return { run, kept: kept.includes(group) || !next?.undo ? swap(kept) : [...kept, next] };
}
/** Trả chữ cũ thì ghi nhớ có số bản mới: nhóm nhận trước đó vào cùng ghi nhớ phải theo số này, không thì bị coi là "đã sửa tiếp". */
function rebase({ run, kept }: Suggestions, target: string, from: number, rev: number): Suggestions {
  const move = (gs: readonly NoteGroup[]) => gs.map((g) => (g.undo?.target === target && g.undo.rev === from ? { ...g, undo: { ...g.undo, rev } } : g));
  return { run: run.at === 'done' ? { ...run, groups: move(run.groups) } : run, kept: move(kept) };
}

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
  const [{ run: state, kept }, setAll] = useState<Suggestions>({ run: { at: 'idle' }, kept: [] });
  const [news, setNews] = useState<UndoNews>(null);
  /** Lượt đang chờ; lượt cũ về muộn thì bỏ. */
  const turn = useRef(0);
  const running = useRef(false);
  const key = ['agents.resolve', { projectId }];
  const q = useQuery({ queryKey: key, queryFn: () => engine.call('agents.resolve', { projectId }), enabled });
  const role = q.data?.roles.find((r) => r.role === 'assistant');
  const agent: Agent | null | undefined = q.data && (role?.selected ? { provider: role.selected.provider, model: role.selected.model } : null);

  const ask = async (notes: readonly PickNote[]) => {
    if (!agent || q.isError || running.current) return; // chưa đọc lại được thì màn không nói sẽ gửi cho ai
    const mine = ++turn.current;
    const sent = notes.slice(0, MEMORY_NOTE_LIMITS.lessons).map((n) => n.note);
    running.current = true;
    setNews(null);
    setAll((s) => ({ run: { at: 'running' }, kept: [...s.kept, ...accepted(s.run)] }));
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
    setAll((s) => ({ ...s, run: next }));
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
    state, kept, news, agent, agentError: q.isError ? toApiError(q.error).code : null,
    retryAgent: () => void q.refetch(),
    ask: (notes: readonly PickNote[]) => void ask(notes),
    stop,
    clear: () => (drop(), setNews(null), setAll({ run: { at: 'idle' }, kept: [] })),
    /** Đổi hoặc bỏ một gợi ý (null). */
    put: (group: NoteGroup, next: NoteGroup | null) => (setNews(null), setAll((s) => replace(s, group, next))),
    rebase: (target: string, from: number, rev: number) => setAll((s) => rebase(s, target, from, rev)),
    tell: setNews,
  };
}
export type GroupingApi = ReturnType<typeof useGrouping>;

/** Gợi ý còn dùng được: đã nhận, hoặc mọi ghi nhớ trong đó vẫn còn để chọn, chưa nằm trong cái khác và chưa đổi chữ từ lúc gửi. */
export function liveGroups({ state, kept }: { state: Grouping; kept: readonly NoteGroup[] }, notes: readonly PickNote[], inside: ReadonlySet<string>): { groups: NoteGroup[]; gone: number } {
  if (state.at !== 'done') return { groups: [...kept], gone: 0 };
  const free = new Set(notes.filter(({ note }) => note.state === 'open' && !inside.has(note.id) && state.revs.get(note.id) === note.rev).map((n) => n.note.id));
  const groups = state.groups.filter((g) => g.undo !== undefined || g.noteIds.every((id) => free.has(id)));
  return { groups: [...kept, ...groups], gone: state.groups.length - groups.length };
}

/** Nhóm nhận sau cũng ghi vào ghi nhớ này: phải tách nhóm đó trước, không thì chữ cũ hơn đè lên. */
export const isUnder = (group: NoteGroup, groups: readonly NoteGroup[]): boolean =>
  group.undo !== undefined && groups.slice(groups.indexOf(group) + 1).some((g) => g.undo?.target === group.undo?.target);
