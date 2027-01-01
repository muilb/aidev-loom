// Từ các bài học đã chọn và kho ở commit base → đúng nội dung từng file sẽ ghi (F15 R39, AC-15-41). Mỗi file đều đọc lại bằng chính bộ
// đọc kho của app trước khi trả ra, nên bản app đang dùng chắc chắn đọc được.
import { memoryBodyIssue, type MemoryFrontmatter, redactSecrets } from '@aidev/contracts';
import { MEMORY_DIR, parseEntry, type TeamEntry } from '@aidev/service-memory';
import { lessonBody, mocText, unlink } from './body.ts';
import { bodyBytes, entryText, hasHidden, mergePaths, mergeSources, mocLine, plainBlocks, withLine, withStatus } from './entry-text.ts';
import { isListed, LESSON_MOC, matchingMocs } from './moc.ts';
import { repoPath } from './paths.ts';
import { lessonSources, typedSource } from './sources.ts';
import { lessonTags, oneLine, suggestId, suggestSummary, suggestType, validId } from './suggest.ts';
import type { LessonAction, LessonChoice, LessonCut, LessonFile, LessonIssue, LessonPlan, LessonStamp, LessonStore } from './types.ts';

const NEW: LessonAction = { kind: 'new' };
const idOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '').toLowerCase();

/** Kho đang dựng: mỗi lần ghi thì đọc lại mục đó, nên bài học sau thấy dòng mà bài học trước vừa thêm. */
class Draft {
  readonly byId = new Map<string, TeamEntry>();
  /** `id` có file, kể cả file sai định dạng. So chữ thường vì Windows không phân biệt hoa thường. */
  readonly taken: Set<string>;
  readonly files = new Map<string, LessonFile>();
  readonly #base: ReadonlyMap<string, string>;

  constructor(store: LessonStore) {
    this.#base = new Map(store.map((f) => [f.path, f.text]));
    this.taken = new Set(store.map((f) => idOf(f.path)));
    const twice = new Set<string>();
    for (const f of store) {
      const r = parseEntry(f.path, f.text);
      if (!('entry' in r)) continue;
      if (this.byId.has(r.entry.frontmatter.id)) twice.add(r.entry.frontmatter.id);
      this.byId.set(r.entry.frontmatter.id, r.entry);
    }
    // Trùng `id` thì không biết bản nào đúng: coi như không có, như lúc app đọc kho.
    for (const id of twice) this.byId.delete(id);
  }

  textOf(e: TeamEntry): string {
    return this.files.get(e.path)?.content ?? this.#base.get(e.path) ?? '';
  }

  /** Ghi nếu đọc lại được; không được thì trả tên trường sai và không đổi gì. */
  put(path: string, content: string, key: string, added: string): string | null {
    const r = parseEntry(path, content);
    if (!('entry' in r)) return r.issues[0]?.field ?? 'file';
    const old = this.files.get(path);
    this.files.set(path, {
      path, before: this.#base.get(path) ?? null, content, keys: [...new Set([...(old?.keys ?? []), key])], hidden: (old?.hidden ?? false) || hasHidden(added),
    });
    this.byId.set(r.entry.frontmatter.id, r.entry);
    this.taken.add(r.entry.frontmatter.id);
    return null;
  }
}

interface Ready { choice: LessonChoice; action: LessonAction; id: string; summary: string; body: string; target: TeamEntry | undefined }

/** Kiểm phần chưa cần viết file. `targets`: mục đã có mà nhiều bài học cùng nhắm tới thì không biết theo bài nào. */
function check(c: LessonChoice, d: Draft, targets: ReadonlyMap<string, number>, repo: LessonStamp['repo']): LessonIssue[] {
  const { key, note, action = NEW } = c;
  const out: LessonIssue[] = [];
  const target = action.kind === 'new' ? undefined : d.byId.get(action.id);
  if (action.kind !== 'new') {
    if (!target || target.frontmatter.type === 'moc' || target.frontmatter.status !== 'active') out.push({ key, code: 'target_missing' });
    else if ((targets.get(action.id) ?? 0) > 1) out.push({ key, code: 'target_conflict' });
  }
  if (action.kind === 'deprecate') return out;
  for (const field of ['title', 'what', 'why', 'next'] as const) if (note[field].trim() === '') out.push({ key, code: 'incomplete', field });
  if (oneLine(c.summary ?? suggestSummary(note)) === '') out.push({ key, code: 'no_summary' });
  if (c.source !== undefined && typedSource(c.source, repo) === null) out.push({ key, code: 'bad_source' });
  else if (lessonSources(c, repo).length === 0 && !(action.kind === 'update' && target?.frontmatter.sources?.length)) out.push({ key, code: 'no_source' });
  if (action.kind !== 'update' && c.id !== undefined) {
    if (!validId(c.id)) out.push({ key, code: 'bad_id' });
    else if (d.taken.has(c.id)) out.push({ key, code: 'id_taken' });
  }
  return out;
}

/** Cấp `id` cho mọi bài học: `id` người dùng đặt giữ chỗ trước, rồi mới tới `id` gợi ý. */
function assignIds(choices: readonly LessonChoice[], d: Draft, date: string): { ids: Map<string, string>; issues: LessonIssue[] } {
  const ids = new Map<string, string>();
  const issues: LessonIssue[] = [];
  const used = new Set(d.taken);
  for (const c of choices) {
    if (c.action?.kind === 'update' || c.action?.kind === 'deprecate' || c.id === undefined) continue;
    if (used.has(c.id)) issues.push({ key: c.key, code: 'id_taken' });
    used.add(c.id);
    ids.set(c.key, c.id);
  }
  for (const c of choices) {
    if (c.action?.kind === 'deprecate') continue;
    const id = c.action?.kind === 'update' ? c.action.id : ids.get(c.key) ?? suggestId(c.note.title, date, used);
    used.add(id);
    ids.set(c.key, id);
  }
  return { ids, issues };
}

function frontmatter({ choice, action, id, summary, target }: Ready, { date, repo }: LessonStamp): { f: MemoryFrontmatter; cuts: LessonCut[] } {
  const { note, type } = choice;
  const old = action.kind === 'update' ? target?.frontmatter : undefined;
  const paths = mergePaths(note.paths.flatMap((p) => repoPath(p) ?? []), old?.paths ?? []);
  const tags = lessonTags([...note.tags, ...(old?.tags ?? [])], note.outcome);
  const sources = mergeSources(old?.sources ?? [], lessonSources(choice, repo));
  const f: MemoryFrontmatter = {
    related: [], created: date, ...old, id, title: oneLine(note.title), summary, type: type ?? old?.type ?? suggestType(note), status: 'active',
    paths: paths.kept, tags: tags.kept, sources: sources.kept, updated: date,
    supersedes: action.kind === 'supersede' ? [action.id] : old?.supersedes ?? [],
  };
  return { f, cuts: Object.entries({ tags, paths, sources }).flatMap(([field, { cut }]) => (cut === 0 ? [] : [{ key: choice.key, field: field as LessonCut['field'], count: cut }])) };
}

/** Thêm dòng vào trang mục lục. Trang đầy hay không thêm được thì sang `lesson-moc` kế tiếp còn chỗ. */
function list(d: Draft, r: Ready, paths: readonly string[], { date, lang }: LessonStamp): void {
  const line = mocLine(r.id, r.summary);
  const { key } = r.choice;
  const add = (moc: TeamEntry): boolean => {
    const next = withLine(d.textOf(moc), line);
    const parsed = parseEntry(moc.path, next);
    return 'entry' in parsed && parsed.entry.links.includes(r.id) && d.put(moc.path, next, key, line) === null;
  };
  if (isListed(r.id, d.byId)) return;
  if (matchingMocs(paths, d.byId).map(add).includes(true)) return;
  for (let n = 1; ; n++) {
    const id = n === 1 ? LESSON_MOC : `${LESSON_MOC}-${n}`;
    const moc = d.byId.get(id);
    if (moc?.frontmatter.type === 'moc' && moc.frontmatter.status === 'active' && add(moc)) return;
    if (d.taken.has(id)) continue;
    const t = mocText(lang);
    const f: MemoryFrontmatter = { id, title: n === 1 ? t.title : `${t.title} ${n}`, summary: t.summary, type: 'moc', paths: [], tags: [], related: [], status: 'active', supersedes: [], created: date };
    d.put(`${MEMORY_DIR}/${id}.md`, entryText(f, line), key, line);
    return;
  }
}

/** Ghi một bài học vào bản đang dựng. Có lỗi thì không đổi file nào. */
function write(d: Draft, r: Ready, stamp: LessonStamp, cuts: LessonCut[]): LessonIssue[] {
  const { choice: { key }, action, target } = r;
  const retired = target && action.kind !== 'update' ? withStatus(d.textOf(target), action.kind === 'supersede' ? 'superseded' : 'deprecated') : undefined;
  if (target && retired !== undefined) {
    const parsed = parseEntry(target.path, retired);
    if (!('entry' in parsed) || parsed.entry.frontmatter.status === 'active') return [{ key, code: 'invalid', field: 'status' }];
  }
  if (action.kind !== 'deprecate') {
    if (memoryBodyIssue('howto', r.body) !== null) return [{ key, code: 'body_too_large', bytes: bodyBytes(r.body) }];
    const { f, cuts: mine } = frontmatter(r, stamp);
    const text = entryText(f, r.body);
    if (redactSecrets(text) !== text) return [{ key, code: 'secret' }];
    const field = d.put(action.kind === 'update' && target ? target.path : `${MEMORY_DIR}/${r.id}.md`, text, key, text);
    if (field !== null) return [{ key, code: 'invalid', field }];
    cuts.push(...mine);
    list(d, r, f.paths, stamp);
  }
  if (target && retired !== undefined) d.put(target.path, retired, key, '');
  return [];
}

/** `choices` theo thứ tự trên màn hình: thứ tự này quyết định số chống trùng và thứ tự dòng trong trang mục lục. */
export function buildLessonFiles(choices: readonly LessonChoice[], store: LessonStore, stamp: LessonStamp): LessonPlan {
  const d = new Draft(store);
  const targets = new Map<string, number>();
  for (const { action = NEW } of choices) if (action.kind !== 'new') targets.set(action.id, (targets.get(action.id) ?? 0) + 1);
  const { ids, issues: clashes } = assignIds(choices, d, stamp.date);
  const issues: LessonIssue[] = [];
  const bytes: Record<string, number> = {};
  const ready: Ready[] = [];
  const cuts: LessonCut[] = [];
  for (const choice of choices) {
    const { key, note, action = NEW } = choice;
    const found = check(choice, d, targets, stamp.repo);
    const all = found.some((i) => i.code === 'id_taken') ? found : [...found, ...clashes.filter((i) => i.key === key)];
    const body = action.kind === 'deprecate' ? '' : plainBlocks(unlink(lessonBody(choice, { ...stamp, ...choice.decided }), (id) => d.taken.has(id)));
    if (action.kind !== 'deprecate') bytes[key] = bodyBytes(body);
    issues.push(...all);
    if (all.length === 0) ready.push({ choice, action, id: ids.get(key) ?? '', summary: oneLine(choice.summary ?? suggestSummary(note)), body, target: action.kind === 'new' ? undefined : d.byId.get(action.id) });
  }
  for (const r of ready) issues.push(...write(d, r, stamp, cuts));
  const files = [...d.files.values()].filter((f) => f.content !== f.before).sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, bodyBytes: bytes, issues, cuts };
}
