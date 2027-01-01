// Dải bước (F03 R2): ký hiệu + nhãn trạng thái bước. Hình dạng là chính, màu chỉ bổ trợ (NFR-09, AC-03-15):
// thang xám vẫn phân biệt được mọi trạng thái bằng ký hiệu; bước bỏ qua còn có gạch ngang.
import type { DomainEventType, StepView, StepViewState } from '@aidev/contracts';
import { tKey } from '../../../i18n/keys.ts';

export const STEP_SYMBOL: Record<StepViewState, string> = {
  not_started: '·',
  pending: '◌',
  running: '▶',
  passed: '✓',
  failed: '✕',
  skipped: '–',
  cancelled: '⊘',
};

/** Bước đang chờ người duyệt: cùng ký hiệu với session đang chờ (`common/status.ts`), không lẫn với ▶ của bước đang chạy. */
export const APPROVAL_SYMBOL = '●';

export const STEP_STATE_LABEL: Record<StepViewState, string> = {
  not_started: tKey('f03:steps.state.not_started'),
  pending: tKey('f03:steps.state.pending'),
  running: tKey('f03:steps.state.running'),
  passed: tKey('f03:steps.state.passed'),
  failed: tKey('f03:steps.state.failed'),
  skipped: tKey('f03:steps.state.skipped'),
  cancelled: tKey('f03:steps.state.cancelled'),
};

/** Chữ trạng thái của một bước; hỏng mà không có kết quả thì là "chưa chấm được", không phải "trượt" (F07 R3b). */
export const stepStateLabel = (s: StepView): string => (s.cutOff ? tKey('f03:steps.noResult') : STEP_STATE_LABEL[s.state]);

/** Event miền làm dải bước đổi: tải lại `session.steps` (không poll). */
export const STEP_REFRESH_EVENTS: ReadonlySet<DomainEventType> = new Set(['step_started', 'step_finished', 'loop_iteration', 'decision_made']);
