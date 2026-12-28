// Bridge giả `audit.*` (T-12-13) cho test (gắn vào `window.aidev.audit`), theo hợp đồng 01 §4 / `apps/desktop/src/main/audit.ts`:
// `rotateKey` chỉ khi `ok`, `resetKey` chỉ khi `active_key_lost`, sai trạng thái → `{ error: conflict, reason: audit_state }`;
// engine không chạy (`setEngineUp(false)`) → `{ error: conflict, reason: engine_unavailable }`, không đổi khoá.
// Không có vật liệu khoá: chỉ id khoá, ngày tạo, số khoá.
import { ENGINE_UNAVAILABLE, apiError, type ApiError } from '@aidev/contracts';
import type { AuditBridgeState } from '../../engine/transport.ts';
import type { AuditBridge } from '../../shell/audit/useAuditKey.ts';

export interface FakeAudit {
  bridge: AuditBridge;
  current(): AuditBridgeState;
  /** Lý do của các lần `resetKey`. */
  readonly resets: string[];
  /** Engine chạy / không chạy (mặc định chạy). */
  setEngineUp(up: boolean): void;
}

/** F12 R12b / AC-12-42 (#89): lý do viết tự do, không rỗng sau khi bỏ khoảng trắng, tối đa 500 ký tự. */
const validReason = (r: string): boolean => r.trim() !== '' && r.length <= 500;

function keyId(n: number, now: Date): string {
  return `k${now.toISOString().slice(0, 10).replaceAll('-', '')}-${n.toString(16).padStart(6, '0')}`;
}

function fail(error: ApiError): Promise<never> {
  // Bridge thật trả lỗi dạng `{ error: ApiError }` (xem `toApiError`).
  return Promise.reject(Object.assign(new Error(error.code), { error }));
}

export function createFakeAudit(initial: Partial<AuditBridgeState> = {}, now: () => Date = () => new Date()): FakeAudit {
  let n = 1;
  let state: AuditBridgeState = { status: 'ok', activeKeyId: keyId(n, now()), createdAt: now().toISOString(), keyCount: 1, ...initial };
  const resets: string[] = [];
  let engineUp = true;
  const engineDown = (): Promise<never> => fail(apiError('conflict', 'fake: engine', { reason: ENGINE_UNAVAILABLE }));
  const fresh = (keyCount: number): AuditBridgeState => {
    n += 1;
    return { status: 'ok', activeKeyId: keyId(n, now()), createdAt: now().toISOString(), keyCount };
  };
  return {
    current: () => state,
    resets,
    setEngineUp: (up) => void (engineUp = up),
    bridge: {
      state: () => Promise.resolve({ ...state }),
      rotateKey: () => {
        if (!engineUp) return engineDown();
        if (state.status !== 'ok') return fail(apiError('conflict', 'fake: audit state', { reason: 'audit_state' }));
        state = fresh(state.keyCount + 1);
        return Promise.resolve({ ...state });
      },
      resetKey: (reason) => {
        if (!validReason(reason)) return fail(apiError('invalid_input', 'fake: reason'));
        if (!engineUp) return engineDown();
        if (state.status !== 'active_key_lost') return fail(apiError('conflict', 'fake: audit state', { reason: 'audit_state' }));
        resets.push(reason);
        state = fresh(state.keyCount + 1);
        return Promise.resolve({ ...state });
      },
    },
  };
}
