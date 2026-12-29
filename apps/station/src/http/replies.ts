// Dạng trả lời chung của trạm: JSON, lỗi luôn là `{ok: false, error}` (plan F17 §5.1).
import type { ServerResponse } from 'node:http';
import type { StationError } from '@aidev/contracts';

const STATUS: Readonly<Record<StationError['code'], number>> = {
  invalid_input: 400, too_large: 413, not_found: 404, internal: 500, station_version: 426, epoch_changed: 409, unauthorized: 401, revoked: 403,
  invite_invalid: 403, too_many_attempts: 429, card_changed: 409, claim_expired: 409, move_refused: 409, sprint_already_open: 409,
  sprint_cards: 409, project_exists: 409,
};

export function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function sendError(res: ServerResponse, error: StationError): void {
  sendJson(res, { ok: false, error }, STATUS[error.code]);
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
