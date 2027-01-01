// Báo trạm về việc tạo PR bài học (F17 R52): giữ việc cho máy này, ghi link khi có PR, nhường lại khi không tạo được.
import { ApiFailure, apiError, type ApiOutput, type MemoryLesson, STATION_NOTE_LIMITS } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import type { Batch, BatchStore } from './batches.ts';
import type { NoteStation, StationLessons } from './station.ts';

type PrOutput = ApiOutput<'memory.lessons.createPr'>;
const refuse = (reason: string, message: string, details?: Record<string, string>): ApiFailure =>
  new ApiFailure(apiError('conflict', message, { reason, ...(details ? { details } : {}) }));
/** Trạm chỉ giữ việc theo ghi nhớ gốc; ghi nhớ gộp đi theo nó. */
const mains = (lessons: readonly MemoryLesson[]): string[] => lessons.map((l) => l.noteId);

export function lessonHolds({ now }: Pick<KernelServices, 'now'>, batches: BatchStore, station: () => NoteStation | null, onError: (err: unknown) => void = () => undefined) {
  const need = (): StationLessons => {
    const s = station();
    if (s === null) throw refuse('not_joined', 'Máy này chưa nối trạm');
    return s.lessons;
  };

  async function begin(noteIds: readonly string[]): Promise<void> {
    const r = await need().begin(noteIds);
    if (r.ok) return;
    if (r.error.code !== 'pr_taken') throw refuse(r.error.code === 'not_found' ? 'lessons_changed' : 'not_decided', 'Trạm chưa cho tạo PR từ các bài học này');
    const prUrl = r.notes.find((n) => n.lessonPrUrl !== null)?.lessonPrUrl;
    throw prUrl ? refuse('pr_exists', 'Bài học này đã có PR', { prUrl }) : refuse('pr_taken', 'Máy khác đang tạo PR từ các bài học này');
  }

  /** Lần chốt mà trạm đã trả lời về link, trong lần mở app này. Mở lại app thì báo lại một lượt: trạm nhận cùng một mã chỉ một lần. */
  const told = new Set<string>();
  async function tell({ id, prUrl, lessons }: { id: string; prUrl: string; lessons: readonly MemoryLesson[] }): Promise<void> {
    if (told.has(id)) return;
    // Trạm từ chối cũng là đã biết: ghi nhớ đã xoá, hoặc đã có link khác.
    await need().end(mains(lessons), prUrl, id);
    told.add(id);
  }

  let reporting = false;
  async function reportAll(): Promise<void> {
    for (const b of batches.fromStation(now() - STATION_NOTE_LIMITS.keepDays * 86_400_000)) await tell(b);
  }
  return {
    need,
    /** Báo nốt các link trạm có thể chưa nhận. Mất kết nối thì lần nối sau báo tiếp. */
    report(): void {
      if (reporting || station() === null) return;
      reporting = true;
      void reportAll().catch(() => undefined).finally(() => (reporting = false));
    },
    /** Chạy việc tạo PR của một lần chốt từ trạm. PR đã có thì kết quả không phụ thuộc việc báo được trạm hay chưa. */
    async during(b: Batch, work: (hold: () => Promise<void>) => Promise<PrOutput>): Promise<PrOutput> {
      let held = false;
      const release = () => (held ? need().end(mains(b.lessons), null).then(() => undefined).catch(onError) : undefined);
      try {
        const out = await work(async () => {
          await begin(mains(b.lessons));
          held = true;
        });
        if (out.prUrl !== null) await tell({ id: b.id, prUrl: out.prUrl, lessons: b.lessons }).catch(() => undefined);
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
