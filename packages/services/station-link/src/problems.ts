// Lỗi khi gọi trạm → lỗi của Engine API kèm `reason` (02 §13).
import { ApiFailure, apiError, type ApiErrorCode, type BOARD_ERROR_REASONS, type MoveRefusal, type StationError } from '@aidev/contracts';
import { StationFailure } from './client.ts';

type Reason = (typeof BOARD_ERROR_REASONS)[number];

const MESSAGES: Partial<Record<Reason, string>> = {
  station_offline: 'Không nối được với trạm', cert_changed: 'Trạm có chứng chỉ khác bản đã xác nhận', station_version: 'App và trạm khác phiên bản kết nối',
  card_claimed: 'Đã có máy giữ thẻ này', not_accepted: 'Cần nhận lại việc trước khi chạy',
  not_joined: 'Máy này chưa nối trạm, hoặc khoá không còn dùng được', cert_not_confirmed: 'Chưa xác nhận chứng chỉ của trạm',
  invite_invalid: 'Mã mời sai, đã dùng hoặc hết hạn', board_too_large: 'Bảng trạm gửi quá dài', key_storage_unavailable: 'Máy không cất được khoá an toàn',
  plan_changed: 'Bản kế hoạch vừa đổi ở cửa sổ khác', plan_sending: 'Đang đưa kế hoạch đi nên chưa sửa được',
  plan_not_ready: 'Kế hoạch chưa đưa đi được: còn mục thiếu, hoặc thẻ vừa đổi', sprint_already_open: 'Sprint đang mở không phải sprint đã chọn',
};

export function boardFail(code: ApiErrorCode, reason: Reason, details?: Record<string, string>): ApiFailure {
  return new ApiFailure(apiError(code, MESSAGES[reason] ?? 'Trạm từ chối', { reason, ...(details && { details }) }));
}

/** Lỗi của đường nối, không phải câu trả lời của trạm: chưa biết trạm đã làm hay chưa. */
const NOT_CONNECTED = new Set(['station_offline', 'station_version', 'not_joined', 'cert_changed', 'cert_not_confirmed']);
export const disconnected = (err: unknown): boolean => err instanceof ApiFailure && NOT_CONNECTED.has(err.error.reason ?? '');
export const undelivered = (err: unknown): boolean => disconnected(err) || !(err instanceof ApiFailure) || err.error.code === 'internal';

/** Luật R9 không cho chuyển: màn hình nói đúng điều còn thiếu. */
export function refusedMove(refusal: MoveRefusal): ApiFailure {
  if (refusal === 'claimed') return boardFail('conflict', 'card_claimed');
  return refusal === 'not_accepted' ? boardFail('conflict', 'not_accepted') : boardFail('conflict', 'transition_not_allowed', { refusal });
}

/** Mã của trạm → mã của app. Mã vắng ở đây là lỗi lập trình hoặc lỗi trong trạm → `internal`. */
const REFUSALS: Partial<Record<StationError['code'], [ApiErrorCode, Reason]>> = {
  unauthorized: ['conflict', 'not_joined'], revoked: ['conflict', 'not_joined'], station_version: ['unsupported', 'station_version'],
  invite_invalid: ['invalid_input', 'invite_invalid'], too_many_attempts: ['conflict', 'too_many_attempts'],
  card_changed: ['conflict', 'card_changed'], claim_expired: ['conflict', 'claim_expired'], move_refused: ['conflict', 'transition_not_allowed'],
  sprint_already_open: ['conflict', 'sprint_already_open'], sprint_cards: ['conflict', 'sprint_cards'], project_exists: ['conflict', 'project_exists'],
  limit_reached: ['conflict', 'limit_reached'],
};

/** Trạm nói nội dung lệnh sai dạng. App đã kiểm bằng schema của mình trước khi gửi, nên đây là trường hoặc giá trị mà riêng trạm không nhận. */
export const refusedInput = (err: unknown): boolean => err instanceof ApiFailure && err.error.details?.['station'] === 'invalid_input';

export function toApiFailure(err: unknown): unknown {
  if (!(err instanceof StationFailure)) return err;
  const p = err.problem;
  if (p.kind === 'unreachable') return boardFail('conflict', 'station_offline');
  if (p.kind === 'cert_changed') return boardFail('conflict', 'cert_changed');
  if (p.kind === 'version') return boardFail('unsupported', 'station_version');
  if (p.kind === 'too_large') return boardFail('internal', 'board_too_large');
  if (p.kind === 'refused' && p.error.code === 'not_found') return new ApiFailure(apiError('not_found', 'Trạm không có mục này', { reason: 'station_not_found' }));
  const known = p.kind === 'refused' ? REFUSALS[p.error.code] : undefined;
  if (p.kind === 'refused' && p.error.refusal) return refusedMove(p.error.refusal);
  if (known) return boardFail(...known);
  const details = p.kind === 'refused' ? { details: { station: p.error.code } } : {};
  return new ApiFailure(apiError('internal', 'Trạm trả lời sai dạng', { reason: 'station_reply', ...details }));
}
