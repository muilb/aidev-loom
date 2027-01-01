// Luật chọn bài học (F15 R38, R39, F17 R52, AC-15-38): hàm thuần, dùng chung cho tab Ghi nhớ tạm, ghi nhớ trong sprint và đóng sprint.
import {
  type ApiOutput, MEMORY_ENTRY_LIMITS, MEMORY_NOTE_LIMITS, MemoryLessonEditSchema, PrUrlInputSchema, utf8Bytes, type MemoryLesson, type MemoryLessonEdit,
  type MemoryNote, type MemoryNoteContent, type MemoryNoteOutcome,
} from '@aidev/contracts';

/** Một ghi nhớ kèm phần chỉ nơi gọi biết: ai muốn giữ, có đến muộn không (F17 R50, R51), và chữ cho dòng "Lấy từ". */
export interface PickNote {
  note: MemoryNote;
  wanted?: readonly string[];
  late?: boolean;
  from?: readonly string[];
}

/** `seen`: số bản của ghi nhớ mà người dùng đang dựa vào. `into`: ghi nhớ đã gộp → ghi nhớ nhận nó. */
export interface Pick {
  chosen: ReadonlySet<string>;
  into: ReadonlyMap<string, string>;
  seen: ReadonlyMap<string, number>;
}

/** Ba ô phải có chữ thì bài học mới vào PR. */
export const LESSON_PARTS = ['what', 'why', 'next'] as const;
export type LessonPart = (typeof LESSON_PARTS)[number];

/** Đánh dấu sẵn: có người "Muốn giữ", chưa ai chốt, và không đến muộn. */
export const preselected = ({ note, wanted = [], late = false }: PickNote): boolean => note.state === 'open' && wanted.length > 0 && !late;

export const startPick = (notes: readonly PickNote[]): Pick => ({
  chosen: new Set(notes.filter(preselected).map((n) => n.note.id)),
  into: new Map(),
  seen: new Map(notes.map((n) => [n.note.id, n.note.rev])),
});

/** Ghi nhớ của engine chưa ai sửa thì app tự viết "Chuyện gì" từ mã (F15 R35), nên ô đó không tính là thiếu. */
export const missingParts = ({ content, stop, edited }: MemoryNote): LessonPart[] =>
  LESSON_PARTS.filter((p) => content[p].trim() === '' && !(p === 'what' && stop !== null && !edited));

/** Ghi nhớ vừa xuất hiện sau lúc mở màn thì chưa có bản nào để so. */
export const justChanged = (pick: Pick, note: MemoryNote): boolean => note.rev > (pick.seen.get(note.id) ?? note.rev);

/** Chọn riêng một ghi nhớ thì nó thôi nằm trong cái đã nhận nó: không gửi một ghi nhớ hai lần. */
export function choose(pick: Pick, id: string, on: boolean): Pick {
  const chosen = new Set(pick.chosen);
  if (!on) {
    chosen.delete(id);
    return { ...pick, chosen };
  }
  chosen.add(id);
  return { ...pick, chosen, into: without(pick.into, id) };
}

function without(into: Pick['into'], id: string): Map<string, string> {
  const next = new Map(into);
  next.delete(id);
  return next;
}

/** Người dùng đã đọc bản này, hoặc chính họ vừa lưu nó: cái đang chọn vẫn dùng được. */
export const review = (pick: Pick, note: MemoryNote): Pick => ({ ...pick, seen: new Map(pick.seen).set(note.id, note.rev) });

/**
 * Các ghi nhớ đang nằm trong `id`. Cái nhận bị bỏ chọn hay đã có người chốt thì không tính: chúng hiện lại ở danh sách như chưa gộp, chọn lại
 * cái nhận thì gộp lại như cũ.
 */
export function mergedNotes(pick: Pick, notes: readonly PickNote[], id: string): PickNote[] {
  const isOpen = (n: PickNote) => n.note.state === 'open';
  if (!pick.chosen.has(id) || !notes.some((n) => n.note.id === id && isOpen(n))) return [];
  return notes.filter((n) => isOpen(n) && pick.into.get(n.note.id) === id);
}

/** Id của mọi ghi nhớ đang nằm trong ghi nhớ khác. */
export const mergedIds = (pick: Pick, notes: readonly PickNote[]): Set<string> => new Set([...new Set(pick.into.values())].flatMap((to) => mergedNotes(pick, notes, to).map((n) => n.note.id)));

/** Các ghi nhớ có thể nhận `id`. */
export function mergeTargets(pick: Pick, notes: readonly PickNote[], id: string): PickNote[] {
  const inside = mergedIds(pick, notes);
  return notes.filter(({ note }) => note.id !== id && note.state === 'open' && !inside.has(note.id));
}

/** Gộp `id` vào `target` (một trong `mergeTargets`): cái nhận được chọn, và nhận luôn những cái đang thật sự nằm trong `id`. */
export function mergeInto(pick: Pick, notes: readonly PickNote[], id: string, target: string): Pick {
  if (id === target) return pick;
  const along = new Set(mergedNotes(pick, notes, id).map((n) => n.note.id));
  const into = new Map([...without(pick.into, target)].map(([from, to]) => [from, along.has(from) ? target : to] as const)).set(id, target);
  const chosen = new Set(pick.chosen).add(target);
  chosen.delete(id);
  return { ...pick, into, chosen };
}

export const unmerge = (pick: Pick, id: string): Pick => ({ ...pick, into: without(pick.into, id) });

/** Trả các ghi nhớ này, và những cái khi đó đang nằm trong chúng, về đúng chỗ ở `before`. Phần khác của lựa chọn giữ như bây giờ. */
export function restorePick(pick: Pick, before: Pick, ids: readonly string[]): Pick {
  const chosen = new Set(pick.chosen);
  const into = new Map(pick.into);
  for (const id of new Set([...ids, ...[...before.into].flatMap(([from, to]) => (ids.includes(to) ? [from] : []))])) {
    if (before.chosen.has(id)) chosen.add(id);
    else chosen.delete(id);
    const to = before.into.get(id);
    if (to === undefined) into.delete(id);
    else into.set(id, to);
  }
  return { ...pick, chosen, into };
}

/** Dòng này, hay một ghi nhớ đã gộp vào nó, vừa bị người khác sửa. */
export const rowChanged = (pick: Pick, notes: readonly PickNote[], item: PickNote): boolean => [item, ...mergedNotes(pick, notes, item.note.id)].some((n) => justChanged(pick, n.note));

/** Chữ đang gõ của một ghi nhớ, nơi gọi giữ theo `noteId`. `content` null: chưa gõ gì. `rev`: bản người dùng đang dựa vào. */
export interface NoteDraft {
  rev: number;
  content: MemoryNoteContent | null;
  /** Mở để điền chỗ thiếu: con trỏ vào ô trống đầu tiên. */
  toMissing?: true;
  /** Chỉ khi thêm ghi nhớ: nguồn đang gõ. */
  source?: string;
}
/** Khoá nháp của ghi nhớ đang thêm, chưa có mã. */
export const NEW_NOTE = 'new';
/** Sau khi lưu: đóng ô sửa. Đã gõ tiếp trong lúc lưu thì giữ phần mới, trên bản vừa lưu. */
export const afterSave = (now: NoteDraft | undefined, sent: NoteDraft, saved: MemoryNote): NoteDraft | null => (now === undefined || now.content === sent.content ? null : { ...now, rev: saved.rev });
/** "Sửa ghi nhớ này" ở màn xem trước: mở ô sửa, giữ chữ đang gõ dở nếu có. */
export const draftToFill = (note: MemoryNote, old?: NoteDraft): NoteDraft => ({ rev: note.rev, content: null, ...old, toMissing: true });

export interface PickState {
  /** Số ghi nhớ đã chọn, không tính cái đã gộp. */
  chosen: number;
  left: number;
  /** Nhóm chưa có bài học nào được chọn: chỉ nhắc, không chặn (R38). */
  none: MemoryNoteOutcome[];
  /** Đã chọn nhưng còn thiếu ô: chưa vào PR, không chặn đóng sprint. */
  incomplete: string[];
  /** Đã chọn mà có người vừa sửa: phải xem lại rồi mới chốt được (F17 R52). */
  changed: string[];
  /** Các bài học sẽ đưa vào bản xem trước. */
  lessons: MemoryLesson[];
  /** Quá trần một lần gửi: số bài học, và các ghi nhớ nhận quá nhiều cái gộp. */
  over: { lessons: boolean; merged: string[] };
  canPreview: boolean;
}

/** Phần sửa ở màn xem trước, theo mã ghi nhớ; chưa có thì dùng phần đã lưu cùng ghi nhớ. */
export type LessonEdits = ReadonlyMap<string, MemoryLessonEdit>;
export const editOf = (note: MemoryNote, edits?: LessonEdits): MemoryLessonEdit | null => edits?.get(note.id) ?? note.lesson;
/** Chỉ đánh dấu bỏ một mục đã có thì bài học không được ghi, nên thiếu ô cũng được. */
const gaps = (note: MemoryNote, edits?: LessonEdits): LessonPart[] => (editOf(note, edits)?.target?.action === 'deprecate' ? [] : missingParts(note));

export function pickState(pick: Pick, notes: readonly PickNote[], edits?: LessonEdits): PickState {
  const open = notes.map((n) => n.note).filter((n) => n.state === 'open');
  const chosen = open.filter((n) => pick.chosen.has(n.id));
  const inside = mergedIds(pick, notes);
  const used = open.filter((n) => pick.chosen.has(n.id) || inside.has(n.id));
  const incomplete = chosen.filter((n) => gaps(n, edits).length > 0).map((n) => n.id);
  const changed = used.filter((n) => justChanged(pick, n)).map((n) => n.id);
  const lessons = chosen.filter((n) => !incomplete.includes(n.id)).map((n): MemoryLesson => {
    const merged = mergedNotes(pick, notes, n.id).map((m) => m.note.id);
    const edit = editOf(n, edits);
    return { noteId: n.id, ...(merged.length > 0 ? { merged } : {}), ...(edit ? { edit } : {}) };
  });
  const over = { lessons: lessons.length > MEMORY_NOTE_LIMITS.lessons, merged: lessons.filter((l) => (l.merged?.length ?? 0) > MEMORY_NOTE_LIMITS.merged).map((l) => l.noteId) };
  return {
    chosen: chosen.length, left: open.length - used.length, incomplete, changed, lessons, over,
    none: (['success', 'failure'] as const).filter((o) => !chosen.some((n) => n.content.outcome === o)),
    canPreview: lessons.length > 0 && changed.length === 0 && !over.lessons && over.merged.length === 0,
  };
}

/** Chỗ dành cho ba dòng tiêu đề và dòng "Chốt: …" trong thân mục. Engine kiểm lại bằng chữ thật lúc xem trước. */
export const LESSON_FRAME_BYTES = 200;
/** Số byte còn gõ được; âm = quá trần 2 KB của thân. */
export const bytesLeft = (c: Parts): number => MEMORY_ENTRY_LIMITS.bodyBytes - LESSON_FRAME_BYTES - LESSON_PARTS.reduce((n, p) => n + utf8Bytes(c[p]), 0);
/**
 * Số ký tự còn gõ được, để hiện cho người dùng: trần tính theo byte, nên ước theo cỡ chữ đang gõ (ít chữ quá thì theo ngôn ngữ). Âm = phải bớt.
 */
export function charsLeft(c: Parts, language: string): number {
  const text = LESSON_PARTS.map((p) => c[p]).join('');
  const perChar = text.length < 20 ? (language.startsWith('ja') ? 3 : 1.4) : utf8Bytes(text) / text.length;
  const left = bytesLeft(c);
  return left < 0 ? Math.floor(left / perChar) : Math.min(Math.floor(left / perChar), MEMORY_NOTE_LIMITS.text * LESSON_PARTS.length - text.length);
}
type Parts = { readonly [K in LessonPart]: MemoryNoteContent[K] };

/** Số của PR trong link, để hiện "PR #812"; null = không đọc được số. */
export const prNumber = (url: string): string | null => /^https:\/\/[^?#]+\/(\d{1,9})(?:[/?#]|$)/i.exec(url)?.[1] ?? null;

/** Ghi nhớ gõ tay không có session, commit, PR hay đường dẫn nào: kho bắt mỗi mục có nguồn (F15 R15), nên người chốt phải thêm. */
export const needsSource = ({ source, content }: MemoryNote): boolean =>
  source.sessionId === null && source.commit === null && source.prUrl === null && content.paths.length === 0;

/**
 * Nguồn người dùng gõ có giống link PR (https) hoặc đường dẫn trong repo không, để báo ngay lúc gõ. Engine mới biết repo này là repo nào và có
 * file nào (`bad_source`).
 */
export function looksLikeSource(text: string): boolean {
  const s = text.trim();
  if (/^https:\/\//i.test(s)) return PrUrlInputSchema.safeParse(s).success && prNumber(s) !== null;
  const doc = s.replaceAll('\\', '/').replace(/\/$/, '');
  return doc !== '' && doc.length <= 500 && !/^[/~]|^\.aidev(?:\/|$)|^[a-z][a-z0-9+.-]*:|[\p{Cc}\p{Cf}]/iu.test(doc) && !doc.split('/').some((p) => p === '' || p === '.' || p === '..');
}

/** Đổi cách ghi. Cập nhật và đánh dấu bỏ thì file là file của mục cũ, nên bỏ tên file đang gõ: ô đó ẩn đi, tên sai còn lại sẽ chặn mọi sửa đổi sau. */
export function withTarget({ target: _, id, ...rest }: MemoryLessonEdit, target: MemoryLessonEdit['target']): MemoryLessonEdit {
  return { ...rest, ...(id !== undefined && (target === undefined || target.action === 'supersede') ? { id } : {}), ...(target ? { target } : {}) };
}

/** Phần sửa gửi được lên engine: ô xoá trống = để app gợi ý lại. Còn ô sai khuôn → null, giữ bản xem trước đang có. */
export function sendableEdit({ id, source, ...rest }: MemoryLessonEdit): MemoryLessonEdit | null {
  // Đánh dấu bỏ: bài học không được ghi, các ô khác không có tác dụng.
  if (rest.target?.action === 'deprecate') return { target: rest.target };
  const edit = { ...rest, ...(id?.trim() ? { id: id.trim() } : {}), ...(source?.trim() ? { source: source.trim() } : {}) };
  return edit.source !== undefined && !looksLikeSource(edit.source) ? null : (MemoryLessonEditSchema.safeParse(edit).data ?? null);
}

// ───────────────────────── Màn xem trước (R39) ─────────────────────────

export type LessonsPreview = ApiOutput<'memory.lessons.preview'>;
export type LessonProblem = LessonsPreview['problems'][number]['code'];

/** Ghi nhớ đã chọn mà chưa vào PR được, và vì sao: thiếu ô thì chưa gửi lên engine, còn lại do engine báo. */
export function notReady(pick: Pick, notes: readonly PickNote[], preview: LessonsPreview, edits?: LessonEdits): { noteId: string; codes: LessonProblem[] }[] {
  return notes.flatMap(({ note }) => {
    if (note.state !== 'open' || !pick.chosen.has(note.id)) return [];
    const codes = new Set<LessonProblem>([...gaps(note, edits).map((p) => `missing_${p}` as const), ...preview.problems.filter((p) => p.noteId === note.id).map((p) => p.code)]);
    return codes.size === 0 ? [] : [{ noteId: note.id, codes: [...codes] }];
  });
}

/** Sửa ở ghi nhớ mới hết, không sửa được ở màn xem trước. */
export const fixInNote = (codes: readonly LessonProblem[]): boolean => codes.some((c) => c === 'missing_what' || c === 'missing_why' || c === 'missing_next' || c === 'body_too_large');

/** File thật sự vào PR: file của bài học đang đánh dấu, và trang mục lục khi có ít nhất một bài học như vậy. */
export function filesInPr(preview: LessonsPreview, taken: ReadonlySet<string>): LessonsPreview['files'] {
  const own = preview.files.filter((f) => f.noteIds[0] !== undefined && taken.has(f.noteIds[0]));
  return own.length === 0 ? [] : preview.files.filter((f) => own.includes(f) || f.noteIds.length === 0);
}

/** Đánh dấu sẵn ở màn xem trước: mọi bài học, trừ bài có file chứa ký tự ẩn (R39). */
export function startTaken({ files }: LessonsPreview): Set<string> {
  const ids = files.flatMap((f) => f.noteIds.slice(0, 1));
  const hidden = new Set(files.filter((f) => f.hidden).map((f) => f.noteIds[0]));
  return new Set(ids.filter((id) => !hidden.has(id)));
}

/** Một dòng file: `key` là mã của bài học ở file chính của nó, là đường dẫn ở mục cũ bị thay thế và trang mục lục. */
export interface FileRow {
  key: string;
  file: LessonsPreview['files'][number];
  /** Bài học mà dòng này mang ô đánh dấu; mỗi bài học một ô. */
  noteId?: string;
}
/** Thay thế một mục thì bài học có hai file: file mới đứng trước, mục cũ ngay sau. */
export function fileRows({ files }: LessonsPreview): FileRow[] {
  const ids = [...new Set(files.flatMap((f) => f.noteIds.slice(0, 1)))];
  const own = ids.flatMap((noteId) => {
    const mine = files.filter((f) => f.noteIds[0] === noteId);
    const main = mine.find((f) => f.change === 'added') ?? mine[0];
    return [...mine].sort((a, b) => Number(b === main) - Number(a === main)).map((file): FileRow => (file === main ? { key: noteId, file, noteId } : { key: file.path, file }));
  });
  return [...own, ...files.filter((f) => f.noteIds.length === 0).map((file) => ({ key: file.path, file }))];
}
/** Dòng đang mở; nó không còn (đổi cách ghi thì file của mục cũ mất) → file đầu tiên, để khung bên phải không trống. */
export const openRow = (preview: LessonsPreview, waiting: readonly { noteId: string }[], want: string | null): string => {
  const rows = [...fileRows(preview).map((r) => r.key), ...waiting.map((w) => w.noteId)];
  return want !== null && rows.includes(want) ? want : (rows[0] ?? '');
};

/**
 * Bản để hiện khi có bài học bị bỏ dấu. Engine dựng lại không có bài đó (`sent`), vì trang mục lục và mã băm đổi theo; file của nó lấy từ bản đủ
 * (`all`), để vẫn đọc và chọn lại được.
 */
export function withLeftOut(all: LessonsPreview, sent: LessonsPreview | undefined, taken: ReadonlySet<string>): LessonsPreview {
  if (sent === undefined || sent === all) return all;
  const of = (p: LessonsPreview, id: string) => p.files.filter((f) => f.noteIds[0] === id);
  const ids = [...new Set(all.files.flatMap((f) => f.noteIds.slice(0, 1)))];
  const own = ids.flatMap((id) => (taken.has(id) && of(sent, id).length > 0 ? of(sent, id) : of(all, id)));
  const cuts = [...(sent.cuts ?? []), ...(all.cuts ?? []).filter((c) => ids.includes(c.noteId) && !taken.has(c.noteId))];
  return { ...sent, cuts, files: [...own, ...sent.files.filter((f) => f.noteIds.length === 0)] };
}
