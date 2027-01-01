// Engine giả của ghi nhớ tạm (F15 §6; T-15-39) cho dev server và test. Luật lựa chọn, xem trước và chốt thật ở `service-memory-notes`; ở đây chỉ đủ để
// màn đi hết các bước: thiếu nguồn thì báo, bản xem trước đổi theo danh sách gửi lên, đổi chữ sau khi xem thì từ chối chốt.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type MemoryNote } from '@aidev/contracts';
import { hiddenCount } from '../../../components/hidden-chars.ts';
import { looksLikeSource } from '../../../components/notes/lesson-pick.ts';
import { FAKE_PROJECT_IDS } from '../../projects/fake.ts';

type Names = 'memory.notes' | 'memory.note.save' | 'memory.note.drop' | 'memory.note.restore' | 'memory.note.toStation' | 'memory.lessons.preview' | 'memory.lessons.createPr' | 'memory.lessons.group' | 'memory.lessons.groupStop';
type Handlers = { [K in Exclude<Names, 'memory.lessons.group'>]: (i: ApiParsedInput<K>) => ApiOutput<K> } & { 'memory.lessons.group': (i: Group) => Promise<ApiOutput<'memory.lessons.group'>> };
type Group = ApiParsedInput<'memory.lessons.group'>;
type Preview = ApiParsedInput<'memory.lessons.preview'>;

const NO_SOURCE: MemoryNote['source'] = { sessionId: null, stepId: null, cardId: null, commit: null, prUrl: null };

/** Mã đúng khuôn của engine, để bản giả qua được bước kiểm khuôn. */
export const fakeNoteId = (n: number): string => `01JF00000000000000000N${String(n).padStart(4, '0')}`;
const SESSION = '01JF00000000000000000S0001';

export function fakeNote(id: string, { content, ...o }: Partial<Omit<MemoryNote, 'content'>> & { content?: Partial<MemoryNote['content']> } = {}): MemoryNote {
  return {
    id, projectId: FAKE_PROJECT_IDS.webShop, origin: 'agent', state: 'open', rev: 1, edited: false, stop: null, lesson: null,
    source: { ...NO_SOURCE, sessionId: SESSION }, onStation: false, createdAt: 1, decidedAt: null, ...o,
    content: { outcome: 'success', title: id, what: 'gì', why: 'sao', next: 'sau', paths: [], tags: [], ...content },
  };
}

export interface FakeNotesOptions {
  notes?: MemoryNote[];
  /** Kết quả của `createPr`; ném lỗi để thử đẩy hỏng. */
  /** Ghi nhớ trên trạm, để xem trước và tạo PR của một sprint. */
  station?: { find(id: string): MemoryNote | undefined; made(ids: readonly string[], prUrl: string | null): void };
  /** Câu trả lời của AI; ném lỗi để thử từng mã. */
  group?: (i: Group) => ApiOutput<'memory.lessons.group'>['groups'] | Promise<ApiOutput<'memory.lessons.group'>['groups']>;
  pr?: (batchId: string) => Partial<ApiOutput<'memory.lessons.createPr'>>;
}

const hex = (text: string, size: number) => [...text].reduce((h, c) => (Math.imul(h, 31) + (c.codePointAt(0) ?? 0)) >>> 0, 7).toString(16).padStart(8, '0').repeat(8).slice(0, size);

type Ask = NonNullable<FakeNotesOptions['group']>;
function groupHandlers(group: Ask): Pick<Handlers, 'memory.lessons.group' | 'memory.lessons.groupStop'> {
  let stop: (() => void) | null = null;
  return {
    'memory.lessons.group': async (i) => {
      if (stop) throw new ApiFailure(apiError('conflict', 'bận', { reason: 'busy' }));
      const stopped = new Promise<never>((_, no) => (stop = () => no(new ApiFailure(apiError('conflict', 'dừng', { reason: 'stopped' })))));
      try {
        return { groups: await Promise.race([group(i), stopped]), agent: i.agent };
      } finally {
        stop = null;
      }
    },
    'memory.lessons.groupStop': () => {
      const stopped = stop !== null;
      stop?.();
      return { stopped };
    },
  };
}

/** Như engine: tên file từ tiêu đề bỏ dấu; tiêu đề không có chữ Latin nào thì dùng số. */
const fileName = (title: string, noteId: string): string =>
  title.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `lesson-20270101-${Number(noteId.slice(-4)) % 100}`;

export function createFakeNotes({ notes: start = defaultFakeNotes(), pr = () => ({}), group = fakeGroups, station }: FakeNotesOptions = {}): { handlers: Handlers; notes(): MemoryNote[]; put(n: MemoryNote): void } {
  const notes = new Map(start.map((n) => [n.id, n]));
  const batches = new Map<string, { input: Preview; hash: string }>();
  const need = (id: string): MemoryNote => {
    const n = notes.get(id) ?? station?.find(id);
    if (!n) throw new ApiFailure(apiError('not_found', id));
    return n;
  };
  const put = (n: MemoryNote) => (notes.set(n.id, n), { note: n });
  const fresh = (n: MemoryNote, rev: number): void => {
    if (n.rev !== rev) throw new ApiFailure(apiError('conflict', 'rev', { reason: 'state' }));
  };
  const build = ({ lessons, sprintId }: Preview): Omit<ApiOutput<'memory.lessons.preview'>, 'batchId'> => {
    const files: ApiOutput<'memory.lessons.preview'>['files'] = [];
    const problems: ApiOutput<'memory.lessons.preview'>['problems'] = [];
    for (const { noteId, merged = [], edit = {} } of lessons) {
      if (sprintId === undefined && [noteId, ...merged].some((id) => need(id).onStation)) {
        problems.push({ noteId, code: 'on_station' });
        continue;
      }
      const { content: c, source } = need(noteId);
      if (source.sessionId === null && source.prUrl === null && c.paths.length === 0 && !edit.source) {
        problems.push({ noteId, code: 'missing_source' });
        continue;
      }
      const old = edit.target && edit.target.action !== 'supersede' ? edit.target.id : null;
      const id = old ?? edit.id ?? fileName(c.title, noteId);
      const text = `---\nid: ${id}\ntitle: ${c.title}\nsummary: ${edit.summary ?? c.next}\ntype: ${edit.type ?? (c.outcome === 'failure' ? 'pitfall' : 'howto')}\n---\n${c.what}\n\n${c.why}\n\n${c.next}\n`;
      files.push({ path: `.aidev/memory/${id}.md`, change: old === null ? 'added' : 'modified', text, noteIds: [noteId, ...merged], hidden: hiddenCount(text) > 0 });
    }
    if (files.length > 0) files.push({ path: '.aidev/memory/auth-moc.md', change: 'modified', text: `---\nid: auth-moc\ntype: moc\n---\n${files.map((f) => `- [[${f.path.slice(14, -3)}]]`).join('\n')}\n`, noteIds: [], hidden: false });
    return { baseSha: 'a'.repeat(40), contentHash: files.length > 0 ? hex(JSON.stringify(files), 64) : null, files, problems };
  };
  return {
    notes: () => [...notes.values()],
    put: (n) => void put(n),
    handlers: {
      'memory.notes': ({ projectId, state, cursor, limit }) => {
        const rows = [...notes.values()].filter((n) => n.projectId === projectId && (state === undefined || n.state === state)).sort((a, b) => b.createdAt - a.createdAt);
        const from = Number(cursor ?? 0);
        return { items: rows.slice(from, from + limit), nextCursor: from + limit < rows.length ? String(from + limit) : null };
      },
      'memory.note.save': (i) => {
        if (i.content.paths.some((p) => p.split('/').includes('..'))) throw new ApiFailure(apiError('validation_failed', 'đường dẫn', { fieldErrors: { paths: 'not_in_repo' } }));
        if (i.lesson?.source !== undefined && !looksLikeSource(i.lesson.source)) throw new ApiFailure(apiError('validation_failed', 'nguồn', { fieldErrors: { source: 'bad_source' } }));
        if (!('noteId' in i)) return put(fakeNote(fakeNoteId(900 + notes.size), { origin: 'user', edited: true, source: NO_SOURCE, content: i.content, lesson: i.lesson ?? null, createdAt: 1000 + notes.size }));
        const n = need(i.noteId);
        fresh(n, i.rev);
        return put({ ...n, content: i.content, rev: n.rev + 1, edited: true, lesson: i.lesson === undefined ? n.lesson : i.lesson });
      },
      'memory.note.drop': ({ noteId }) => put({ ...need(noteId), state: 'dropped', decidedAt: 2 }),
      'memory.note.restore': ({ noteId }) => put({ ...need(noteId), state: 'open', decidedAt: null }),
      'memory.note.toStation': ({ noteId, rev }) => {
        const n = need(noteId);
        if (n.state !== 'open') throw new ApiFailure(apiError('conflict', 'đã chọn hay đã bỏ', { reason: 'not_open' }));
        fresh(n, rev);
        return put({ ...n, hold: 'queued' });
      },
      'memory.lessons.preview': (input) => {
        const made = build(input);
        if (made.contentHash === null) return { ...made, batchId: null };
        const batchId = `01JF00000000000000000B${String(batches.size + 1).padStart(4, '0')}`;
        batches.set(batchId, { input, hash: made.contentHash });
        return { ...made, batchId };
      },
      'memory.lessons.createPr': ({ batchId, contentHash }) => {
        const batch = batches.get(batchId);
        if (!batch) throw new ApiFailure(apiError('not_found', batchId));
        if (build(batch.input).contentHash !== contentHash) throw new ApiFailure(apiError('conflict', 'đã đổi', { reason: 'lessons_changed' }));
        const out = pr(batchId);
        const made = { branch: 'aidev/an/memory-1', commitSha: 'c'.repeat(40), prUrl: 'https://git.example.com/web-shop/pull/815', ...out };
        const ids = batch.input.lessons.flatMap((l) => [l.noteId, ...(l.merged ?? [])]);
        if (batch.input.sprintId !== undefined) station?.made(ids, made.prUrl);
        else for (const id of ids) put({ ...need(id), state: 'chosen', decidedAt: 2 });
        return made;
      },
      ...groupHandlers(group),
    },
  };
}

/** Gom hai ghi nhớ mẫu về token; danh sách không có đủ cả hai thì không có nhóm nào. */
const fakeGroups = ({ noteIds }: Group): ApiOutput<'memory.lessons.group'>['groups'] => {
  const both = [fakeNoteId(4), fakeNoteId(5)];
  if (!both.every((id) => noteIds.includes(id))) return [];
  return [{ noteIds: both, content: { outcome: 'failure', title: 'Token hết hạn hoặc bị dùng hai lần', what: 'Hai tab cùng refresh thì một tab bị đăng xuất; form mất chữ khi token hết hạn.', why: 'Mỗi tab gọi thẳng endpoint và form không giữ bản nháp.', next: 'Luôn gọi qua TokenService, và giữ bản nháp trước khi gọi.', paths: ['src/auth/token.ts'], tags: ['auth'] } }];
};

/** Ghi nhớ mẫu của `web-shop`: đủ hai nhóm, một cái thiếu "Vì sao", một cái gõ tay chưa có nguồn, một cái engine tự ghi. */
export function defaultFakeNotes(): MemoryNote[] {
  return [
    fakeNote(fakeNoteId(1), { createdAt: 6, hold: 'repo', content: { title: 'Chạy test theo từng gói', what: 'Chạy test của đúng gói vừa sửa trước, rồi mới chạy cả bộ.', why: 'Cả bộ mất 6 phút, một gói mất 10 giây.', next: 'Sửa gói nào thì chạy test gói đó trước.', paths: ['packages/auth'], tags: ['test'] } }),
    fakeNote(fakeNoteId(2), { createdAt: 5, onStation: true, content: { title: 'Tách màn hình trước khi thêm nút', what: 'Tách file màn hình rồi mới thêm nút.', why: '', next: 'Tách trước, thêm sau.' } }),
    fakeNote(fakeNoteId(3), { createdAt: 4, origin: 'user', source: NO_SOURCE, hold: 'typed', content: { title: 'Hỏi lại khi yêu cầu có hai nghĩa', what: 'Hỏi lại một câu trước khi code.', why: 'Yêu cầu có hai cách hiểu.', next: 'Hỏi trước khi code.' } }),
    fakeNote(fakeNoteId(4), { createdAt: 3, source: { ...NO_SOURCE, sessionId: SESSION, prUrl: 'https://git.example.com/web-shop/pull/812' }, content: { outcome: 'failure', title: 'Refresh token phải đi qua TokenService', what: 'Hai tab cùng refresh thì một tab bị đăng xuất.', why: 'Mỗi tab gọi thẳng endpoint nên token cũ bị dùng hai lần.', next: 'Luôn gọi qua TokenService.', paths: ['src/auth/token.ts'], tags: ['auth'] } }),
    fakeNote(fakeNoteId(5), { createdAt: 2, hold: 'queued', content: { outcome: 'failure', title: 'Token hết hạn lúc đang lưu', what: 'Form mất chữ khi token hết hạn.', why: 'Không giữ bản nháp.', next: 'Giữ bản nháp trước khi gọi.' } }),
    fakeNote(fakeNoteId(6), { createdAt: 1, origin: 'engine', stop: { stepId: 'test', reason: 'budget_exceeded', loops: 2 }, content: { outcome: 'failure', title: '', what: '', why: '', next: '' } }),
  ];
}
