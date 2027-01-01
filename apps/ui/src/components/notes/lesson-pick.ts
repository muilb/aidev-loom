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

export function choose(pick: Pick, id: string, on: boolean): Pick {
  const chosen = new Set(pick.chosen);
  if (on) chosen.add(id);
  else chosen.delete(id);
  return { ...pick, chosen };
}

/** Người dùng đã đọc bản này, hoặc chính họ vừa lưu nó: cái đang chọn vẫn dùng được. */
export const review = (pick: Pick, note: MemoryNote): Pick => ({ ...pick, seen: new Map(pick.seen).set(note.id, note.rev) });

/** Gộp `id` vào `target`: cái nhận được chọn, và nhận luôn những cái đã gộp vào `id`. */
export function mergeInto(pick: Pick, id: string, target: string): Pick {
  if (id === target || pick.into.has(target)) return pick;
  const into = new Map([...pick.into].map(([from, to]) => [from, to === id ? target : to] as const)).set(id, target);
  const chosen = new Set(pick.chosen).add(target);
  chosen.delete(id);
  return { ...pick, into, chosen };
}

export function unmerge(pick: Pick, id: string): Pick {
  const into = new Map(pick.into);
  into.delete(id);
  return { ...pick, into };
}

export const mergedInto = (pick: Pick, id: string): string[] => [...pick.into].filter(([, to]) => to === id).map(([from]) => from);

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
  canPreview: boolean;
}

export function pickState(pick: Pick, notes: readonly PickNote[]): PickState {
  const open = notes.map((n) => n.note).filter((n) => n.state === 'open');
  const chosen = open.filter((n) => pick.chosen.has(n.id));
  const used = open.filter((n) => pick.chosen.has(n.id) || pick.into.has(n.id));
  const incomplete = chosen.filter((n) => missingParts(n).length > 0).map((n) => n.id);
  const changed = used.filter((n) => justChanged(pick, n)).map((n) => n.id);
  const lessons = chosen.filter((n) => !incomplete.includes(n.id)).map((n): MemoryLesson => {
    const merged = mergedInto(pick, n.id);
    return { noteId: n.id, ...(merged.length > 0 ? { merged } : {}), ...(n.lesson ? { edit: n.lesson } : {}) };
  });
  return {
    chosen: chosen.length, left: open.length - used.length, incomplete, changed, lessons,
    none: (['success', 'failure'] as const).filter((o) => !chosen.some((n) => n.content.outcome === o)),
    canPreview: lessons.length > 0 && changed.length === 0,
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
  return doc !== '' && doc.length <= 500 && !/^\/|^[a-z][a-z0-9+.-]*:|[\p{Cc}\p{Cf}]/iu.test(doc) && !doc.split('/').some((p) => p === '' || p === '.' || p === '..');
}

/** Phần sửa gửi được lên engine: ô xoá trống = để app gợi ý lại. Còn ô sai khuôn → null, giữ bản xem trước đang có. */
export function sendableEdit({ id, source, ...rest }: MemoryLessonEdit): MemoryLessonEdit | null {
  const edit = { ...rest, ...(id?.trim() ? { id: id.trim() } : {}), ...(source?.trim() ? { source: source.trim() } : {}) };
  return edit.source !== undefined && !looksLikeSource(edit.source) ? null : (MemoryLessonEditSchema.safeParse(edit).data ?? null);
}

// ───────────────────────── Màn xem trước (R39) ─────────────────────────

export type LessonsPreview = ApiOutput<'memory.lessons.preview'>;
export type LessonProblem = LessonsPreview['problems'][number]['code'];

/** Ghi nhớ đã chọn mà chưa vào PR được, và vì sao: thiếu ô thì chưa gửi lên engine, còn lại do engine báo. */
export function notReady(pick: Pick, notes: readonly PickNote[], preview: LessonsPreview): { noteId: string; codes: LessonProblem[] }[] {
  return notes.flatMap(({ note }) => {
    if (note.state !== 'open' || !pick.chosen.has(note.id)) return [];
    const codes = new Set<LessonProblem>([...missingParts(note).map((p) => `missing_${p}` as const), ...preview.problems.filter((p) => p.noteId === note.id).map((p) => p.code)]);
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
