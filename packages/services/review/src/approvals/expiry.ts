// Hết hạn approval (F09 R6, T-09-04): `pending` quá `expiresAt` (payload, plan F09 §3) → approval `expired` + session
// `failed: approval_expired` resumable (resume chạy lại bước approval), ghi qua `applyHuman` một transaction, `actor=system`.
// Một hẹn giờ cho hạn gần nhất, đặt lại sau event đổi tập đang chờ (huỷ session → không còn chờ → bỏ hẹn). `engine-host`
// bật sau `recover()` lúc khởi động (quét bản ghi quá hạn khi engine tắt) và đóng khi tắt.
import { ApiFailure } from '@aidev/contracts';
import { applyHuman, type KernelServices } from '@aidev/kernel';

export interface ExpiryTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
/** `sweep`: hết hạn tối đa `limit` bản ghi rồi hẹn lại, trả số đã hết hạn. `close`: bỏ hẹn giờ, ngừng nghe event. */
export interface ApprovalExpiry { sweep(): number; close(): void }
export interface ExpiryOptions { timers?: ExpiryTimers; limit?: number; onError?: (err: unknown) => void }

export const EXPIRY_SWEEP_LIMIT = 100;
/** Lỗi khác `conflict` → thử lại sau chừng này (không quét 0 ms liên tục). Hẹn tối đa 2^31 − 1 ms (giới hạn `setTimeout`). */
export const EXPIRY_RETRY_MS = 60_000;
const MAX_DELAY_MS = 2_147_483_647;
const RESCHEDULE_ON = new Set(['approval_requested', 'approval_decided', 'session_state']);
const AT = `json_extract(a.payload_json, '$.expiresAt')`;
// Chỉ approval đang được chờ: session `waiting`, step run tạo approval còn `running`.
const WAITED = `FROM approvals a JOIN sessions s ON s.id = a.session_id JOIN step_runs r ON r.id = a.step_run_id
  WHERE a.state = 'pending' AND s.state = 'waiting' AND r.state = 'running' AND ${AT} IS NOT NULL`;

export function startApprovalExpiry(services: KernelServices, opts: ExpiryOptions = {}): ApprovalExpiry {
  const timers = opts.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as never) };
  const onError = opts.onError ?? (() => {});
  const db = services.db;
  let timer: unknown = null;
  let closed = false;
  let sweeping = false;
  const clear = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  };
  function schedule(minDelay: number): void {
    clear();
    const next = closed ? null : db.prepare(`SELECT MIN(${AT}) AS at ${WAITED}`).get<{ at: number | null }>()?.at ?? null;
    if (next === null) return;
    const delay = Math.min(Math.max(next - services.now(), minDelay, 0), MAX_DELAY_MS);
    timer = timers.setTimeout(() => {
      timer = null;
      try {
        sweep();
      } catch (err) {
        onError(err);
      }
    }, delay);
  }
  function sweep(): number {
    if (closed) return 0;
    const due = db.prepare(`SELECT a.id AS id, a.session_id AS sessionId ${WAITED} AND ${AT} <= ? ORDER BY ${AT}, a.id LIMIT ?`)
      .all<{ id: string; sessionId: string }>(services.now(), opts.limit ?? EXPIRY_SWEEP_LIMIT);
    let expired = 0;
    let failed = false;
    sweeping = true;
    for (const row of due) {
      try {
        applyHuman(services, {
          sessionId: row.sessionId, actor: 'system', session: { failed: 'approval_expired', resumable: true },
          write: (d) => (d.prepare(`UPDATE approvals SET state = 'expired' WHERE id = ? AND state = 'pending'`).run(row.id).changes === 0 ? 'conflict' : 'ok'),
        });
        expired += 1;
      } catch (err) {
        // `conflict`: người vừa quyết định / session vừa đổi state — không còn gì để hết hạn.
        if (err instanceof ApiFailure && err.error.code === 'conflict') continue;
        failed = true;
        onError(err);
      }
    }
    sweeping = false;
    schedule(failed ? EXPIRY_RETRY_MS : 0);
    return expired;
  }
  const unsubscribe = services.bus.subscribe((events) => {
    if (!sweeping && !closed && events.some((e) => RESCHEDULE_ON.has(e.type))) schedule(0);
  });
  return { sweep, close: () => ((closed = true), unsubscribe(), clear()) };
}
