// "Xem trước" và "Tạo PR" bài học (F15 R39, T-15-37). Người xem bấm "Tạo PR" chỉ gửi mã của lần xem và mã băm: app dựng lại mọi file từ ghi nhớ
// và commit base mới nhất, khác một byte so với lúc xem thì không tạo.
import { createHash } from 'node:crypto';
import { ApiFailure, type ApiOutput, apiError, type MemoryLesson, type MemoryNote, type SourceRef } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { parseEntry } from '@aidev/service-memory';
import {
  buildLessonFiles, fromEdit, type LessonChoice, type LessonFile, type LessonIssue, type LessonLang, type LessonNote, type LessonPlan, typedSource,
} from '@aidev/service-memory-lessons';
import { type Batch, createBatchStore, DRAFT_KEEP_MS, idsOf, type KeptLesson } from './batches.ts';
import { filesHash, type LessonBase, type LessonGit } from './lesson-git.ts';
import { type LessonDesk, localDesk, stationDesk } from './lesson-desk.ts';
import { type Hold, lessonHolds } from './lesson-holds.ts';
import type { NoteStation } from './station.ts';
import type { NoteStore } from './store.ts';

type Preview = ApiOutput<'memory.lessons.preview'>;
type Problem = Preview['problems'][number];
type PrOutput = ApiOutput<'memory.lessons.createPr'>;

const changed = (): ApiFailure => new ApiFailure(apiError('conflict', 'Ghi nhớ hoặc kho memory đã đổi từ lúc xem trước', { reason: 'lessons_changed' }));
const union = (lists: readonly (readonly string[])[]): string[] => [...new Set(lists.flat())];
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
function lessonNote(notes: readonly MemoryNote[], base: LessonBase, desk: LessonDesk): LessonNote {
  const [main] = notes as readonly [MemoryNote, ...MemoryNote[]];
  return { ...main.content, paths: union(notes.map((n) => n.content.paths)), tags: union(notes.map((n) => n.content.tags)), sources: notes.flatMap((n) => sourceOf(n, base)), cards: union(notes.map((n) => (n.source.cardId === null ? [] : [desk.cardKey(n.source.cardId) ?? '']))).filter(Boolean) };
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

interface Built { base: LessonBase; by: string; plan: LessonPlan; problems: Problem[]; used: readonly KeptLesson[] }
type Open = (projectId: string, sprintId: string | null, decidedOnly: boolean) => Promise<LessonDesk>;

/** Dựng mọi file của bản xem từ ghi nhớ và commit base. Dùng chung cho lúc xem và lúc tạo nên hai lần ra cùng một kết quả. */
function builder(git: LessonGit) {
  return async function build(projectId: string, desk: LessonDesk, lessons: readonly MemoryLesson[], at: number): Promise<Built> {
    const all = lessons.map((l) => ({ l, notes: desk.notes(l), who: desk.decided(l) })).filter(({ l }) => !desk.elsewhere(l));
    const problems = lessons.filter(desk.elsewhere).map(({ noteId }): Problem => ({ noteId, code: 'on_station' }));
    const base = await git.base(projectId);
    const me = all.every((x) => x.who !== null) ? '' : await git.decider(projectId);
    const choices = all.map(({ l, notes, who }): LessonChoice => ({
      key: l.noteId, note: lessonNote(notes, base, desk), ...fromEdit(l.edit ?? notes[0]?.lesson), ...(who && { decided: { decidedBy: who.by, date: dayOf(who.at ?? at) } }),
    }));
    const stamp = { decidedBy: me, date: dayOf(at), lang: git.lang(), repo: { remote: base.remote, files: base.files }, ...(desk.sprint === null ? {} : { sprint: desk.sprint }) };
    const plan = buildLessonFiles(choices, base.store, stamp);
    const bad = new Set(plan.issues.map((i) => i.key));
    const good = all.filter(({ l }) => !bad.has(l.noteId));
    const by = union([good.map(({ who }) => who?.by ?? me)]).join(', ');
    // Bài học chưa dựng được không thuộc lần chốt này, nên không được để lại dấu nào trong các file.
    const files = bad.size === 0 ? plan.files : buildLessonFiles(choices.filter((c) => !bad.has(c.key)), base.store, stamp).files;
    return { base, by, plan: { ...plan, files }, problems: [...problems, ...plan.issues.map(problem)], used: good.map(({ l, notes }) => ({ ...l, ...(notes[0] && { rev: notes[0].rev }) })) };
  };
}

/** Hai nửa của "Tạo PR": ghi commit, rồi đẩy và mở PR. Nửa sau làm lại được khi lần trước dở. */
function lessonPr(services: KernelRouter['services'], store: NoteStore, git: LessonGit, { build, open, chosen }: { build: ReturnType<typeof builder>; open: Open; chosen(noteId: string): void }) {
  const batches = createBatchStore(services);
  /** Dựng lại rồi so với bản đã xem. Ghi nhớ không còn mở cũng là đã đổi. */
  async function rebuild(projectId: string, b: Batch): Promise<Built> {
    if (services.now() - b.createdAt > DRAFT_KEEP_MS || (b.sprintId === null && b.lessons.flatMap(idsOf).some((id) => store.get(projectId, id)?.state !== 'open'))) throw changed();
    const built = await build(projectId, await open(projectId, b.sprintId, true), b.lessons, b.createdAt);
    if (built.plan.files.length === 0 || previewHash(built.plan.files) !== b.contentHash) throw changed();
    return built;
  }

  /** `hold`: giữ việc trên trạm, và chắc rằng chữ trên trạm vẫn là bản vừa dựng. */
  async function commit(projectId: string, b: Batch, hold: Hold): Promise<void> {
    const { base, by, plan, used } = await rebuild(projectId, b);
    await hold(used);
    const files = plan.files.map(({ path, content }) => ({ path, content }));
    const made = await git.commit({ projectId, baseSha: base.sha, files, title: PR_TEXT[git.lang()].title(dayOf(b.createdAt)), from: batches.count(projectId) + 1 });
    const entryIds = files.map((f) => entryId(f.path));
    services.events.transact((emit) => {
      batches.committed(b.id, { by, baseSha: base.sha, ...made, contentHash: filesHash(files), entryIds, lessons: used });
      const ids = used.flatMap(idsOf);
      for (const id of ids) chosen(id);
      // Từ trạm thì việc chốt đã ghi ở `board_lessons_chosen`.
      if (b.sprintId === null) emit({ type: 'memory_lessons_chosen', actor: 'user', payload: { batchId: b.id, chosen: ids.length, dropped: 0 } });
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
      // `origin` khác địa chỉ project đã ghi nhận (F10 R5): màn hình nói lý do và cách đi tiếp.
      const cause: Record<string, string> = (err as { reason?: unknown } | null)?.reason === 'remote_changed' ? { cause: 'remote_changed' } : {};
      throw new ApiFailure(apiError('conflict', `Chưa đẩy được branch ${b.branch}: ${why}`.slice(0, 4000), { reason: 'push_failed', details: { branch: b.branch, ...cause } }));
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

interface LessonPorts { station(): NoteStation | null; onError?: ((err: unknown) => void) | undefined }

export function registerLessonHandlers(router: KernelRouter, store: NoteStore, git: LessonGit, { station, onError }: LessonPorts): { purge(): void; report(): void } {
  const { services } = router;
  const batches = createBatchStore(services);
  const holds = lessonHolds(services, batches, station, onError);
  const open: Open = async (projectId, sprintId, decidedOnly) =>
    sprintId === null ? localDesk(store, station(), projectId) : stationDesk(projectId, await holds.need().sprint(projectId, sprintId), decidedOnly);
  const build = builder(git);
  const { commit, publish } = lessonPr(services, store, git, {
    build, open,
    chosen(id) {
      store.setState(id, 'chosen');
      station()?.forget(id);
    },
  });

  router.handle('memory.lessons.preview', async ({ projectId, sprintId = null, lessons }): Promise<Preview> => {
    batches.purge();
    const at = services.now();
    const { base, plan, problems, used } = await build(projectId, await open(projectId, sprintId, false), lessons, at);
    const { files } = plan;
    const noteIds = new Map(lessons.map((l) => [l.noteId, idsOf(l)]));
    const contentHash = files.length === 0 ? null : previewHash(files);
    return {
      batchId: contentHash === null ? null : batches.draft({ projectId, sprintId, baseSha: base.sha, contentHash, lessons: used, at }),
      baseSha: base.sha, contentHash,
      files: files.map((f) => ({ path: f.path, change: f.before === null ? 'added' : 'modified', text: f.content, noteIds: isMoc(f) ? [] : f.keys.flatMap((k) => noteIds.get(k) ?? []), hidden: f.hidden })),
      problems,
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
  /** Đẩy hỏng rồi tạo lại từ "Ghi nhớ" thì ra commit mới: dọn branch của lần hỏng (F15 R39). Chạy sau khi đã trả lời, hỏng thì branch cũ vẫn còn như trước. */
  async function tidy(projectId: string, b: Batch): Promise<void> {
    if (b.sprintId === null) return;
    for (const old of batches.replacedBy(projectId, b)) if (await git.drop({ projectId, branch: old.branch, sha: old.sha })) batches.dropped(old.id);
  }
  router.handle('memory.lessons.createPr', ({ projectId, batchId, contentHash }) => inTurn(projectId, async () => {
    const read = (): Batch => {
      const b = batches.get(projectId, batchId);
      if (!b) throw changed();
      return b;
    };
    const b = read();
    // Lần đã được lần sau thay và dọn branch thì không còn gì để làm tiếp.
    if (b.contentHash !== contentHash || (b.state !== 'draft' && b.branch === null)) throw changed();
    const made = async (hold: Hold): Promise<PrOutput> => {
      if (b.state === 'draft') await commit(projectId, b, hold);
      else if (b.prUrl === null) await hold(b.lessons);
      const out = await publish(projectId, read(), b.state !== 'draft');
      if (read().state === 'pushed') void inTurn(projectId, () => tidy(projectId, read())).catch(onError);
      return out;
    };
    const { sprintId } = b;
    return sprintId === null ? made(() => Promise.resolve()) : holds.during(projectId, { ...b, sprintId }, made);
  }));
  router.handle('memory.lessons.unfinished', async ({ projectId, sprintId }): Promise<ApiOutput<'memory.lessons.unfinished'>> => {
    const all = batches.unfinished(projectId, sprintId ?? null);
    const rows = sprintId === undefined || all.length === 0 ? all : await holds.open(projectId, sprintId, all);
    const open = rows.length > 0 && (await git.hasRemote(projectId)) ? rows : [];
    return {
      items: open.map((b) => ({
        batchId: b.id, contentHash: b.contentHash, sprintId: b.sprintId, branch: b.branch, commitSha: b.sha, step: b.state === 'pushed' ? 'pr' : 'push',
        noteIds: b.lessons.flatMap(idsOf), decidedAt: b.decidedAt,
      })),
    };
  });
  return { purge: batches.purge, report: holds.report };
}
