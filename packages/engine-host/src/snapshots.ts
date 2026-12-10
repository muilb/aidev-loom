// Trạng thái ban đầu của topic `slots` / `approvals` cho kết nối mới (02 §11, F16 R6, R7): ngay khi client kết nối,
// engine đẩy một event mỗi topic để thanh trạng thái có số liệu mà không phải poll; sau đó chỉ đẩy khi có thay đổi.
import {
  type ApprovalsTopicEvent, SCHEDULER_LIMITS, type SlotsTopicEvent, type Topic, topicEventSchema,
} from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

/** Nguồn trạng thái hiện tại của một topic (scheduler của kernel cung cấp cho `slots`). */
export interface TopicSnapshotSource<E> {
  snapshot(): E;
}

/** Trường tuỳ chọn trên `KernelServices`: chưa có → engine-host đẩy giá trị nhàn rỗi. */
export interface SnapshotServices {
  slots?: TopicSnapshotSource<SlotsTopicEvent>;
  approvals?: TopicSnapshotSource<ApprovalsTopicEvent>;
}

/** Chưa có scheduler: không chạy gì, `maxParallel` mặc định (02 §14.1). */
export const IDLE_SLOTS: SlotsTopicEvent = {
  type: 'slots', running: 0, maxParallel: SCHEDULER_LIMITS.defaultMaxParallel, queued: 0, providers: [],
};
/** Phase 1 chưa có việc "Cần bạn" (F16 R6). */
export const NO_APPROVALS: ApprovalsTopicEvent = { type: 'approvals', pending: 0 };

function take<E>(topic: Topic, source: TopicSnapshotSource<E> | undefined, fallback: E, onError: (e: unknown) => void): E {
  if (!source) return fallback;
  try {
    const event = source.snapshot();
    if (topicEventSchema(topic).safeParse(event).success) return event;
    onError(new Error(`engine-host: snapshot topic ${topic} sai schema, dùng giá trị mặc định`));
  } catch (err) {
    onError(err);
  }
  return fallback;
}

/** Push ban đầu cho một kết nối mới, theo thứ tự `slots`, `approvals`. */
export function initialPushes(services: KernelServices, onError: (e: unknown) => void): [Topic, unknown][] {
  const s: KernelServices & SnapshotServices = services;
  return [
    ['slots', take('slots', s.slots, IDLE_SLOTS, onError)],
    ['approvals', take('approvals', s.approvals, NO_APPROVALS, onError)],
  ];
}
