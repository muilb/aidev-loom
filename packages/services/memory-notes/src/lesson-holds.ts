// Báo trạm về việc tạo PR bài học (F17 R52): giữ việc cho máy này, ghi link khi có PR, nhường lại khi không tạo được.
import { ApiFailure, apiError, type ApiOutput, type MemoryLesson, STATION_NOTE_LIMITS, type StationNote } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import type { Batch, BatchStore, KeptLesson } from './batches.ts';
import type { NoteStation, StationLessons } from './station.ts';

type PrOutput = ApiOutput<'memory.lessons.createPr'>;
/** Giữ việc cho đúng các bản ghi nhớ này. */
export type Hold = (lessons: readonly KeptLesson[]) => Promise<void>;
const refuse = (reason: string, message: string, details?: Record<string, string>): ApiFailure =>
  new ApiFailure(apiError('conflict', message, { reason, ...(details ? { details } : {}) }));
/** Trạm chỉ giữ việc theo ghi nhớ gốc; ghi nhớ gộp đi theo nó. */
const mains = (lessons: readonly MemoryLesson[]): string[] => lessons.map((l) => l.noteId);
/** Chữ trên trạm vẫn là bản đã dựng. Ghi nhớ gộp vào thì sau khi chốt không sửa được nữa nên chỉ cần xem ghi nhớ gốc. */
const same = (lessons: readonly KeptLesson[], notes: readonly StationNote[]): boolean => lessons.every((l) => notes.find((n) => n.id === l.noteId)?.rev === l.rev);

export function lessonHolds({ now }: Pick<KernelServices, 'now'>, batches: BatchStore, station: () => NoteStation | null, onError: (err: unknown) => void = () => undefined) {
  const need = (): StationLessons => {
    const s = station();
    if (s === null) throw refuse('not_joined', 'Máy này chưa nối trạm');
    return s.lessons;
  };

  async function begin(lessons: readonly KeptLesson[]): Promise<readonly StationNote[]> {
    const r = await need().begin(mains(lessons));
    if (r.ok) return r.notes;
    if (r.error.code !== 'pr_taken') throw refuse(r.error.code === 'not_found' ? 'lessons_changed' : 'not_decided', 'Trạm chưa cho tạo PR từ các bài học này');
    const prUrl = r.notes.find((n) => n.lessonPrUrl !== null)?.lessonPrUrl;
    if (prUrl) throw refuse('pr_exists', 'Bài học này đã có PR', { prUrl });
    const deviceId = r.notes.find((n) => n.making !== null)?.making?.deviceId;
    throw refuse('pr_taken', 'Máy khác đang tạo PR từ các bài học này', deviceId ? { deviceId } : undefined);
  }

  /** Lần chốt mà trạm đã trả lời về link, trong lần mở app này. Mở lại app thì báo lại một lượt: trạm nhận cùng một mã chỉ một lần. */
  const told = new Set<string>();
  async function tell({ id, projectId, sprintId, prUrl, lessons }: ReturnType<BatchStore['fromStation']>[number]): Promise<void> {
    if (told.has(id)) return;
    // Máy có thể đã chuyển sang trạm khác: sprint không có ở trạm đang nối thì ném, không gửi link đi đâu cả.
    await need().sprint(projectId, sprintId);
    // Trạm từ chối cũng là đã biết: ghi nhớ đã xoá, hoặc đã có link khác.
    await need().end(mains(lessons), prUrl, id);
    told.add(id);
  }

  let reporting = false;
  async function reportAll(): Promise<void> {
    for (const b of batches.fromStation(now() - STATION_NOTE_LIMITS.keepDays * 86_400_000)) await tell(b).catch(() => undefined);
  }
  return {
    need,
    /** Báo nốt các link trạm có thể chưa nhận. Mất kết nối thì lần nối sau báo tiếp. */
    report(): void {
      if (reporting || station() === null) return;
      reporting = true;
      void reportAll().catch(onError).finally(() => (reporting = false));
    },
    /** Các lần dở còn làm tiếp được: máy khác đã có PR, hoặc chữ đã sang bản khác thì thôi. Không hỏi được trạm thì giữ nguyên. */
    async open<B extends { lessons: readonly KeptLesson[] }>(projectId: string, sprintId: string, rows: readonly B[]): Promise<readonly B[]> {
      const notes = station() === null ? null : await need().sprint(projectId, sprintId).then((s) => s.notes, () => null);
      return notes === null ? rows : rows.filter(({ lessons }) => same(lessons, notes) && !notes.some((n) => n.lessonPrUrl !== null && mains(lessons).includes(n.id)));
    },
    /** Chạy việc tạo PR của một lần chốt từ trạm. PR đã có thì kết quả không phụ thuộc việc báo được trạm hay chưa. */
    async during(projectId: string, b: Batch & { sprintId: string }, work: (hold: Hold) => Promise<PrOutput>): Promise<PrOutput> {
      let held = false;
      const release = () => (held ? need().end(mains(b.lessons), null).then(() => undefined).catch(onError) : undefined);
      try {
        const out = await work(async (lessons) => {
          const notes = await begin(lessons);
          held = true;
          // Từ đây trạm không nhận sửa nữa, nên so một lần là đủ.
          if (!same(lessons, notes)) throw refuse('lessons_changed', 'Ghi nhớ đã đổi từ lúc xem trước');
        });
        if (out.prUrl !== null) await tell({ ...b, projectId, prUrl: out.prUrl, lessons: [...b.lessons] }).catch(() => undefined);
        // Có link mở trang tạo PR thì người dùng đang tạo tay: giữ việc tới hết hạn.
        else if (out.compareUrl === undefined) await release();
        return out;
      } catch (err) {
        // Lỗi có mã thì chắc chắn chưa có PR. Lỗi khác có thể tới sau lúc PR đã tạo: giữ việc, bấm lại thì app tìm PR của commit đó.
        if (err instanceof ApiFailure) await release();
        throw err;
      }
    },
  };
}
