// "Xem trước" và "Tạo PR" bài học (F15 R39, T-15-37). Người xem bấm "Tạo PR" chỉ gửi mã của lần xem và mã băm: app dựng lại mọi file từ ghi nhớ
// và commit base mới nhất, khác một byte so với lúc xem thì không tạo.
import { createHash } from 'node:crypto';
import { ApiFailure, type ApiOutput, apiError, type MemoryLesson, type MemoryNote, type SourceRef } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { parseEntry } from '@aidev/service-memory';
import { type Batch, createBatchStore, DRAFT_KEEP_MS } from './batches.ts';
import { buildLessonFiles } from './files/plan.ts';
import { fromEdit, typedSource } from './files/sources.ts';
import type { LessonChoice, LessonFile, LessonIssue, LessonLang, LessonNote, LessonPlan } from './files/types.ts';
import { filesHash, type LessonBase, type LessonGit } from './lesson-git.ts';
import type { NoteStore } from './store.ts';

type Preview = ApiOutput<'memory.lessons.preview'>;
type Problem = Preview['problems'][number];
type PrOutput = ApiOutput<'memory.lessons.createPr'>;

const changed = (): ApiFailure => new ApiFailure(apiError('conflict', 'Ghi nhớ hoặc kho memory đã đổi từ lúc xem trước', { reason: 'lessons_changed' }));
const union = (lists: readonly (readonly string[])[]): string[] => [...new Set(lists.flat())];
const idsOf = (l: MemoryLesson): string[] => [l.noteId, ...(l.merged ?? [])];
const dayOf = (at: number): string => {
  const d = new Date(at);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

/** Mã băm của bản xem: có cả chữ đang có ở base, để không ghi đè lên một bản mới hơn mà người chốt chưa thấy. */
const previewHash = (files: readonly LessonFile[]): string => createHash('sha256').update(JSON.stringify(files.map((f) => [f.path, f.before, f.content]))).digest('hex');

function sourceOf({ source: s }: MemoryNote, base: LessonBase): SourceRef[] {
  const pr = s.prUrl === null ? null : typedSource(s.prUrl, { remote: base.remote });
  const ref: SourceRef = { ...(s.sessionId === null ? {} : { session: s.sessionId }), ...(pr?.pr === undefined ? {} : { pr: pr.pr }), ...(s.commit === null ? {} : { sha: s.commit }) };
  return Object.keys(ref).length === 0 ? [] : [ref];
}

/** Ghi nhớ gốc cho chữ của bài học; ghi nhớ gộp vào chỉ thêm nguồn, đường dẫn và tag. */
function lessonNote(notes: readonly MemoryNote[], base: LessonBase): LessonNote {
  const [main] = notes as readonly [MemoryNote, ...MemoryNote[]];
  return { ...main.content, paths: union(notes.map((n) => n.content.paths)), tags: union(notes.map((n) => n.content.tags)), sources: notes.flatMap((n) => sourceOf(n, base)), cards: [] };
}

const PROBLEM = {
  no_summary: 'missing_summary', no_source: 'missing_source', bad_source: 'bad_source', body_too_large: 'body_too_large', bad_id: 'bad_id', id_taken: 'id_taken',
  target_missing: 'target_missing', target_conflict: 'target_conflict', secret: 'secret', invalid: 'invalid',
} as const satisfies Record<Exclude<LessonIssue['code'], 'incomplete'>, Problem['code']>;
const MISSING: Readonly<Record<string, Problem['code']>> = { title: 'missing_title', what: 'missing_what', why: 'missing_why', next: 'missing_next' };
const problem = ({ key, code, field = '', bytes }: LessonIssue): Problem =>
  ({ noteId: key, code: code === 'incomplete' ? (MISSING[field] ?? 'invalid') : PROBLEM[code], ...(bytes === undefined ? {} : { bytes }) });

const isMoc = (f: LessonFile): boolean => {
  const r = parseEntry(f.path, f.content);
  return 'entry' in r && r.entry.frontmatter.type === 'moc';
};
const entryId = (path: string): string => path.slice(path.lastIndexOf('/') + 1, -'.md'.length);

const PR_TEXT = {
  vi: { title: (day: string) => `Bài học của nhóm ${day}`, by: 'Người chốt', files: 'Các mục', note: 'Nội dung đúng như bản người chốt đã xem trong aidev.' },
  ja: { title: (day: string) => `チームの教訓 ${day}`, by: '確定した人', files: '項目', note: '内容は確定した人が aidev で確認したものと同じです。' },
} as const satisfies Record<LessonLang, unknown>;

interface Built { base: LessonBase; by: string; plan: LessonPlan; used: readonly MemoryLesson[] }

/** Dựng mọi file của bản xem từ ghi nhớ và commit base. Dùng chung cho lúc xem và lúc tạo nên hai lần ra cùng một kết quả. */
function builder(store: NoteStore, git: LessonGit) {
  const openNote = (projectId: string, id: string): MemoryNote => {
    const note = store.get(projectId, id);
    if (!note) throw new ApiFailure(apiError('not_found', `Không có ghi nhớ ${id}`));
    if (note.state !== 'open') throw new ApiFailure(apiError('conflict', 'Ghi nhớ đã được chọn hoặc đã bỏ', { reason: 'state' }));
    return note;
  };

  async function build(projectId: string, lessons: readonly MemoryLesson[], at: number): Promise<Built> {
    const [base, by] = [await git.base(projectId), await git.decider(projectId)];
    const choices = lessons.map((l): LessonChoice => {
      const notes = idsOf(l).map((id) => openNote(projectId, id));
      return { key: l.noteId, note: lessonNote(notes, base), ...fromEdit(l.edit ?? notes[0]?.lesson) };
    });
    const plan = buildLessonFiles(choices, base.store, { decidedBy: by, date: dayOf(at), lang: git.lang(), repo: { remote: base.remote, files: base.files } });
    const bad = new Set(plan.issues.map((i) => i.key));
    return { base, by, plan, used: lessons.filter((l) => !bad.has(l.noteId)) };
  }
  return build;
}

/** Hai nửa của "Tạo PR": ghi commit, rồi đẩy và mở PR. Nửa sau làm lại được khi lần trước dở. */
function lessonPr(services: KernelRouter['services'], store: NoteStore, git: LessonGit, build: ReturnType<typeof builder>) {
  const batches = createBatchStore(services);
  /** Dựng lại rồi so với bản đã xem. Ghi nhớ không còn mở cũng là đã đổi. */
  async function rebuild(projectId: string, b: Batch): Promise<Built> {
    if (services.now() - b.createdAt > DRAFT_KEEP_MS || b.lessons.flatMap(idsOf).some((id) => store.get(projectId, id)?.state !== 'open')) throw changed();
    const built = await build(projectId, b.lessons, b.createdAt);
    if (built.plan.files.length === 0 || previewHash(built.plan.files) !== b.contentHash) throw changed();
    return built;
  }

  async function commit(projectId: string, b: Batch): Promise<void> {
    const { base, by, plan, used } = await rebuild(projectId, b);
    const files = plan.files.map(({ path, content }) => ({ path, content }));
    const made = await git.commit({ projectId, baseSha: base.sha, files, title: PR_TEXT[git.lang()].title(dayOf(b.createdAt)), from: batches.count(projectId) + 1 });
    const entryIds = files.map((f) => entryId(f.path));
    services.events.transact((emit) => {
      batches.committed(b.id, { by, baseSha: base.sha, ...made, contentHash: filesHash(files), entryIds });
      const ids = used.flatMap(idsOf);
      for (const id of ids) store.setState(id, 'chosen');
      emit({ type: 'memory_lessons_chosen', actor: 'user', payload: { batchId: b.id, chosen: ids.length, dropped: 0 } });
      emit({ type: 'memory_committed', actor: 'user', payload: { sha: made.sha, entryIds, batchId: b.id } });
    });
  }

  async function publish(projectId: string, b: Batch, again: boolean): Promise<PrOutput> {
    const made = batches.commitOf(b.id);
    if (b.branch === null || !made) throw new Error(`lần chốt ${b.id} không có commit`);
    const at = { projectId, branch: b.branch, sha: made.sha };
    const out = { branch: b.branch, commitSha: made.sha };
    if (b.prUrl !== null) return { ...out, prUrl: b.prUrl };
    let pushed: boolean;
    try {
      pushed = await git.push(at);
    } catch (err) {
      batches.setState(b.id, 'failed');
      const why = err instanceof Error ? err.message : String(err);
      throw new ApiFailure(apiError('conflict', `Chưa đẩy được branch ${b.branch}: ${why}`.slice(0, 4000), { reason: 'push_failed', details: { branch: b.branch } }));
    }
    if (!pushed) return { ...out, prUrl: null };
    batches.setState(b.id, 'pushed');
    const t = PR_TEXT[git.lang()];
    const body = [`${t.by}: ${b.decidedBy ?? ''}`, `${t.files}:\n${made.entryIds.map((id) => `- \`${id}\``).join('\n')}`, t.note].join('\n\n');
    const { url, ...rest } = await git.openPr({ ...at, baseSha: b.baseSha, title: t.title(dayOf(b.createdAt)), body, again });
    if (url !== null) batches.setState(b.id, 'pushed', url);
    return { ...out, prUrl: url, ...rest };
  }
  return { commit, publish };
}

export function registerLessonHandlers(router: KernelRouter, store: NoteStore, git: LessonGit): { purge(): void } {
  const { services } = router;
  const batches = createBatchStore(services);
  const build = builder(store, git);
  const { commit, publish } = lessonPr(services, store, git, build);

  router.handle('memory.lessons.preview', async ({ projectId, sprintId, lessons }): Promise<Preview> => {
    if (sprintId !== undefined) throw new ApiFailure(apiError('unsupported', 'Chưa dựng được bài học từ ghi nhớ trên trạm', { reason: 'station_notes' }));
    batches.purge();
    const at = services.now();
    const { base, plan } = await build(projectId, lessons, at);
    const { files } = plan;
    const noteIds = new Map(lessons.map((l) => [l.noteId, idsOf(l)]));
    const contentHash = files.length === 0 ? null : previewHash(files);
    return {
      batchId: contentHash === null ? null : batches.draft({ projectId, baseSha: base.sha, contentHash, lessons, at }),
      baseSha: base.sha, contentHash,
      files: files.map((f) => ({ path: f.path, change: f.before === null ? 'added' : 'modified', text: f.content, noteIds: isMoc(f) ? [] : f.keys.flatMap((k) => noteIds.get(k) ?? []), hidden: f.hidden })),
      problems: plan.issues.map(problem),
      ...(plan.cuts.length === 0 ? {} : { cuts: plan.cuts.map(({ key, field, count }) => ({ noteId: key, field, count })) }),
    };
  });

  /** Mỗi project một lần tạo một lúc: bấm hai lần thì lần sau thấy kết quả của lần trước. */
  const tails = new Map<string, Promise<unknown>>();
  const inTurn = <T>(projectId: string, fn: () => Promise<T>): Promise<T> => {
    const next = (tails.get(projectId) ?? Promise.resolve()).then(fn, fn);
    tails.set(projectId, next);
    void next.catch(() => undefined).finally(() => tails.get(projectId) === next && tails.delete(projectId));
    return next;
  };
  router.handle('memory.lessons.createPr', ({ projectId, batchId, contentHash }) => inTurn(projectId, async () => {
    const read = (): Batch => {
      const b = batches.get(projectId, batchId);
      if (!b) throw changed();
      return b;
    };
    const b = read();
    if (b.contentHash !== contentHash) throw changed();
    if (b.state === 'draft') await commit(projectId, b);
    return publish(projectId, read(), b.state !== 'draft');
  }));
  router.handle('memory.lessons.unfinished', async ({ projectId, sprintId }): Promise<ApiOutput<'memory.lessons.unfinished'>> => {
    const rows = batches.unfinished(projectId, sprintId ?? null);
    const open = rows.length > 0 && (await git.hasRemote(projectId)) ? rows : [];
    return {
      items: open.map((b) => ({
        batchId: b.id, contentHash: b.contentHash, sprintId: b.sprintId, branch: b.branch, commitSha: b.sha, step: b.state === 'pushed' ? 'pr' : 'push',
        noteIds: b.lessons.flatMap(idsOf), decidedAt: b.decidedAt,
      })),
    };
  });
  return { purge: batches.purge };
}
