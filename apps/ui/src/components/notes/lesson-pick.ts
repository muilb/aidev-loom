// Luật chọn bài học (F15 R38, R39, F17 R52, AC-15-38): hàm thuần, dùng chung cho tab Ghi nhớ tạm, ghi nhớ trong sprint và đóng sprint.
import { MEMORY_ENTRY_LIMITS, PrUrlInputSchema, utf8Bytes, type MemoryLesson, type MemoryNote, type MemoryNoteContent, type MemoryNoteOutcome } from '@aidev/contracts';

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
type Parts = { readonly [K in LessonPart]: MemoryNoteContent[K] };

/** Ghi nhớ gõ tay không có session, commit, PR hay đường dẫn nào: kho bắt mỗi mục có nguồn (F15 R15), nên người chốt phải thêm. */
export const needsSource = ({ source, content }: MemoryNote): boolean =>
  source.sessionId === null && source.commit === null && source.prUrl === null && content.paths.length === 0;

/** Nguồn người dùng gõ: link PR (https) hoặc đường dẫn trong repo. Chỉ lưu làm chữ, app không mở. `null` = chưa đúng dạng nào. */
export function readSource(text: string): { pr: string } | { doc: string } | null {
  const s = text.trim();
  if (/^https:\/\//i.test(s)) return PrUrlInputSchema.safeParse(s).success && /\/\d+(?:[/?#]|$)/.test(s) ? { pr: s } : null;
  const doc = s.replaceAll('\\', '/');
  const bad = doc === '' || doc.length > 500 || /^\/|^[a-z][a-z0-9+.-]*:/i.test(doc) || /[\p{Cc}\p{Cf}]/u.test(doc) || doc.split('/').some((p) => p === '' || p === '.' || p === '..');
  return bad ? null : { doc };
}
