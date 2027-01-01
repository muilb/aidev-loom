// Ghi nhớ của sprint ở engine giả của bảng việc (F17 R51, R52; T-17-101): kiểm số bản như trạm thật.
import { ApiFailure, apiError, type ApiOutput, type MemoryNoteContent, type StationNote, type StationNoteLog } from '@aidev/contracts';
import { FAKE_DEVICES, FAKE_MEMBERS, FAKE_NOW, fakeId } from './fake-data.ts';
import { fail, ME, notFound, type FakeNotes, type Handlers, type Store } from './fake-store.ts';

export function fakeStationNote(n: number, over: Partial<Omit<StationNote, 'content'>> & { content?: Partial<MemoryNoteContent> } = {}): StationNote {
  const { content, ...rest } = over;
  return {
    id: fakeId('T', 900 + n), sprintId: fakeId('S', 3), cardId: null, origin: 'agent', stop: null, commit: null, prUrl: null, memberId: FAKE_MEMBERS.an, deviceId: FAKE_DEVICES.anPc,
    rev: 1, edited: false, late: false, wantedBy: [], state: 'open', lesson: null, mergedInto: null, decidedBy: null, decidedAt: null, lessonPrUrl: null, making: null,
    createdAt: FAKE_NOW, updatedAt: FAKE_NOW, ...rest,
    content: { outcome: 'success', title: `Ghi nhớ ${n}`, what: 'Chuyện', why: 'Vì', next: 'Lần sau', paths: [], tags: [], ...content },
  };
}

/** Như engine: đường dẫn ra ngoài repo thì không gửi lên trạm. */
const inRepo = ({ paths }: MemoryNoteContent): void => {
  if (paths.some((p) => p.split('/').includes('..'))) throw new ApiFailure(apiError('validation_failed', 'đường dẫn', { fieldErrors: { paths: 'not_in_repo' } }));
};

export function noteHandlers(s: Store, emit: (projectId: string) => void, opts: FakeNotes = {}) {
  const notes = [...(opts.notes ?? [])];
  const logs = new Map<string, StationNoteLog>(notes.map((n) => [n.id, [{ at: n.createdAt, memberId: n.memberId, deviceId: n.deviceId, action: 'note.add', fields: [] }]]));
  const find = (id: string) => notes.find((n) => n.id === id) ?? notFound();
  const put = (projectId: string, next: StationNote, action: StationNoteLog[number]['action'], memberId: string = ME): ApiOutput<'board.note.save'> => {
    const at = notes.findIndex((n) => n.id === next.id);
    if (at < 0) notes.push(next);
    else notes[at] = next;
    logs.set(next.id, [{ at: FAKE_NOW, memberId, deviceId: FAKE_DEVICES.anPc, action, fields: [] }, ...(logs.get(next.id) ?? [])]);
    emit(projectId);
    return { note: next };
  };
  const edit = (projectId: string, noteId: string, content: Partial<MemoryNoteContent>, memberId?: string) => {
    const old = find(noteId);
    return put(projectId, { ...old, content: { ...old.content, ...content }, rev: old.rev + 1, edited: true }, 'note.save', memberId);
  };
  return {
    notes: (): readonly StationNote[] => notes,
    /** Một máy vừa tạo xong PR bài học. */
    lessonPr: (projectId: string, ids: readonly string[], lessonPrUrl: string | null) => ids.forEach((id) => put(projectId, { ...find(id), lessonPrUrl }, 'lessons.end')),
    /** Người khác sửa ở máy của họ. */
    editElsewhere: (projectId: string, noteId: string, content: Partial<MemoryNoteContent>) => void edit(projectId, noteId, content, FAKE_MEMBERS.binh),
    /** Người khác chốt: ghi nhớ thành bài học. */
    decideElsewhere: (projectId: string, noteId: string) =>
      void put(projectId, { ...find(noteId), state: 'chosen', decidedAt: FAKE_NOW, decidedBy: FAKE_MEMBERS.binh }, 'notes.decide', FAKE_MEMBERS.binh),
    handlers: {
      'board.notes': ({ projectId, sprintId }) => {
        s.boardOf(projectId);
        s.writable();
        return { sprint: opts.old ? null : { notes: notes.filter((n) => n.sprintId === sprintId), refused: opts.refused ?? 0, closedAt: opts.closedAt ?? null } };
      },
      'board.note.log': ({ noteId }) => ({ log: logs.get(noteId) ?? [] }),
      'board.note.add': ({ projectId, sprintId, content }) => {
        s.writable();
        inRepo(content);
        return put(projectId, { ...fakeStationNote(0, { sprintId, origin: 'user', content }), id: s.newId('T') }, 'note.add');
      },
      'board.note.save': ({ projectId, noteId, expectedRev, content, lesson }) => {
        s.writable();
        inRepo(content);
        if (find(noteId).rev !== expectedRev) fail('note_changed');
        const saved = edit(projectId, noteId, content);
        return lesson === undefined ? saved : put(projectId, { ...saved.note, lesson }, 'note.save');
      },
      'board.note.want': ({ projectId, noteId, want }) => {
        s.writable();
        const old = find(noteId);
        return put(projectId, { ...old, wantedBy: [...old.wantedBy.filter((m) => m !== ME), ...(want ? [ME] : [])] }, 'note.want');
      },
      'board.notes.decide': ({ projectId, chosen, dropped }) => {
        s.writable();
        const all = [...chosen.flatMap((c) => [c, ...c.merged]), ...dropped].map(({ noteId, rev }) => ({ note: find(noteId), rev }));
        if (all.some((n) => n.note.state !== 'open')) fail('already_decided');
        if (all.some((n) => n.note.rev !== n.rev)) fail('note_changed');
        const into = new Map(chosen.flatMap((c) => c.merged.map((m) => [m.noteId, c.noteId] as const)));
        const out = new Set(dropped.map((d) => d.noteId));
        return { notes: all.map(({ note }) => put(projectId, { ...note, state: out.has(note.id) ? 'dropped' : 'chosen', mergedInto: into.get(note.id) ?? null, decidedBy: ME, decidedAt: FAKE_NOW }, 'notes.decide').note) };
      },
    } satisfies Partial<Handlers>,
  };
}
