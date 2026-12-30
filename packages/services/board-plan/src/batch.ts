// Gửi một loạt lệnh tới trạm (plan F17 §11.2). Mã và nội dung có sẵn trong kho của bên gọi; file này không biết gì về sprint hay thẻ, để
// chat soạn thẻ dùng lại.
import { undelivered } from '@aidev/service-station-link';

export interface BatchStep<C = unknown> {
  /** Mã lệnh: gửi lại cùng mã thì trạm trả kết quả cũ, không làm hai lần (R25). */
  id: string;
  /** Các bước cùng mục đi liền nhau; một bước bị từ chối thì các bước sau của mục đó bị bỏ. */
  item: string;
  command: C;
}
export type BatchResult<R> = { reply: R } | { error: unknown };

export interface BatchPort<C, R> {
  /** Các bước chưa xong, đọc từ kho. `null` = loạt đã bị bỏ. */
  waiting(): readonly BatchStep<C>[] | null;
  send(step: BatchStep<C>): Promise<R>;
  /** Ghi kết quả và `left` (các bước còn lại) trong một transaction, xong mới tới bước sau. `false` = không gửi tiếp. */
  save(step: BatchStep<C>, result: BatchResult<R>, left: BatchStep<C>[]): boolean;
}
/** `stopped`: chưa biết trạm đã làm bước đó chưa, nên nó còn nguyên trong kho. `gone`: loạt đã bị bỏ, hoặc `save` bảo dừng. */
export type BatchEnd = { end: 'finished' | 'gone' } | { end: 'stopped'; error: unknown };

export async function runBatch<C, R>({ waiting, send, save }: BatchPort<C, R>): Promise<BatchEnd> {
  for (;;) {
    const step = waiting()?.[0];
    if (!step) return { end: waiting() ? 'finished' : 'gone' };
    const result = await send(step).then((reply): BatchResult<R> => ({ reply }), (error: unknown): BatchResult<R> => ({ error }));
    // Trong lúc chờ, loạt có thể đã bị xoá hoặc bị thay.
    const now = waiting();
    if (!now?.some((s) => s.id === step.id)) return { end: 'gone' };
    if ('error' in result && undelivered(result.error)) return { end: 'stopped', error: result.error };
    if (!save(step, result, now.filter((s) => ('error' in result ? s.item !== step.item : s.id !== step.id)))) return { end: 'gone' };
  }
}
