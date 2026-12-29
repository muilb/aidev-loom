// kernel/human — cổng người tham gia (F09, T-09-02; ADR-014 §2): `HumanGateway` trên port `ReviewPort`, hàm áp
// `applyHuman`, topic `approvals`. Bản cài `ReviewPort` ở `@aidev/service-review` (T-09-03).
import type { DomainEventView } from '@aidev/contracts';
import type { Publish } from '../session/repo.ts';
import type { KernelServices } from '../services.ts';
import type { ReviewPort } from './port.ts';

export { applyHuman, applyHumanIn, type HumanApply, type HumanSessionChange } from './apply.ts';
export { createHumanGateway, HUMAN_FEEDBACK_MAX_BYTES, humanFeedbackOf, pendingApprovalOf, REQUEST_CHANGES_MAX_ATTEMPTS } from './gateway.ts';
export type { ApprovalRequest, HumanRequest, InputRequest, ReviewPort } from './port.ts';

/** Event có thể đổi số approval đang chờ (tạo, quyết định, hết hạn / huỷ qua `session_state`). */
const RECOUNT_ON = new Set(['approval_requested', 'approval_decided', 'session_state']);

/** Đẩy topic `approvals` `{pending}` sau commit khi số đang chờ đổi (02 §11, F16 R6). Trả hàm huỷ. */
export function watchApprovals(services: KernelServices, port: ReviewPort, publish: Publish, onError: (err: unknown) => void): () => void {
  // Trạng thái lúc đăng ký đã có ở push ban đầu của kết nối (engine-host `initialPushes`): chỉ đẩy khi đổi.
  let last = -1;
  try {
    last = port.pending();
  } catch (err) {
    onError(err);
  }
  return services.bus.subscribe((events: readonly DomainEventView[]) => {
    if (!events.some((e) => RECOUNT_ON.has(e.type))) return;
    try {
      const pending = port.pending();
      if (pending === last) return;
      last = pending;
      publish('approvals', [{ type: 'approvals', pending }]);
    } catch (err) {
      onError(err);
    }
  });
}
