// Port người tham gia của lõi (F09, ADR-014 §2, Q-F09-1 phương án b): lõi khai, `service-review` cài (T-09-03),
// `engine-host` nối vào `KernelRuntime.review`. Lõi không đọc / ghi bảng `approvals`: mọi phần ghi do dịch vụ dựng
// (`ReviewWrite`) và lõi chạy trong transaction của mình (`applyHuman`, INV-03).
import type { HumanGateway, HumanOutcome } from '@aidev/contracts';
import type { ReviewWrite } from '../runner/findings.ts';

export type ApprovalRequest = Parameters<HumanGateway['requestApproval']>[0];
export type InputRequest = Parameters<HumanGateway['requestInput']>[0];
/** Yêu cầu của bước gửi qua `ctx.human` (`approval`: thẻ duyệt; `input`: form / quyết định lên người). */
export type HumanRequest = ({ type: 'approval' } & ApprovalRequest) | ({ type: 'input' } & InputRequest);

export interface ReviewPort {
  /**
   * Dựng bản ghi `approvals(pending)` cho step run (event `approval_requested`, `expiresAt`, cờ thông báo — T-09-03).
   * Chưa ghi gì: `write` chạy trong transaction `running → waiting` của lõi; `approvalId` là token của `StepWaiting`.
   */
  newApproval(at: { sessionId: string; stepRunId: string }, req: HumanRequest): { approvalId: string; write: ReviewWrite };
  /** Quyết định đã ghi của approval; `null` = chưa có. */
  outcome(approvalId: string): HumanOutcome | null;
  /** Số approval đang `pending` (topic `approvals`, F16 R6). */
  pending(): number;
  /**
   * Đóng (`cancelled`) approval còn `pending` của session đã kết thúc hẳn, tức không chạy tiếp được: `cancelled`,
   * `succeeded`, `failed` không `resumable` (F09 R9). Lõi gọi trong transaction huỷ session; `null` = mọi session, lúc
   * khởi động. Chạy lại không đổi gì thêm. Vắng → không đóng.
   */
  closeEnded?(sessionId: string | null): ReviewWrite;
  /** `input.submit` dạng approval (Q-F09-2): dịch vụ kiểm theo loại rồi ghi qua `applyHuman`; trả id session. Vắng → `unsupported`. */
  submit?(input: { approvalId: string; values: Readonly<Record<string, unknown>> }): string;
}
