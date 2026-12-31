// Dạng trả lời chung của trạm: JSON, lỗi luôn là `{ok: false, error}` (plan F17 §5.1).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { StationError } from '@aidev/contracts';

const STATUS: Readonly<Record<StationError['code'], number>> = {
  invalid_input: 400, too_large: 413, not_found: 404, internal: 500, station_version: 426, epoch_changed: 409, unauthorized: 401, revoked: 403,
  invite_invalid: 403, too_many_attempts: 429, card_changed: 409, claim_expired: 409, move_refused: 409, sprint_already_open: 409,
  sprint_cards: 409, project_exists: 409, limit_reached: 409,
};

export function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function sendError(res: ServerResponse, error: StationError): void {
  sendJson(res, { ok: false, error }, STATUS[error.code]);
}

/** Từ lúc trả lỗi tới lúc đóng kết nối còn thân chưa đọc: đóng ngay thì app có thể mất luôn câu trả lời. */
const CLOSE_AFTER_MS = 1_000;

/** Trả lỗi cho yêu cầu mà thân chưa gửi xong. Không đọc tiếp phần còn lại, và đóng kết nối sau một khoảng ngắn. */
export function refuseUnread(req: IncomingMessage, res: ServerResponse, error: StationError): void {
  const text = JSON.stringify({ ok: false, error });
  res.writeHead(STATUS[error.code], {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), connection: 'close',
  });
  // Chưa `end()`: Node sẽ đóng kết nối ngay lúc đó.
  res.write(text);
  const { socket } = req;
  const timer = setTimeout(() => socket.destroy(), CLOSE_AFTER_MS);
  socket.once('close', () => clearTimeout(timer));
}

/** Yêu cầu bị từ chối trước khi tới phần xử lý lệnh. */
export class HttpRefusal extends Error {
  readonly code: StationError['code'];
  constructor(code: StationError['code']) {
    super(code);
    this.name = 'HttpRefusal';
    this.code = code;
  }
}
