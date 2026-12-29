// Cổng `SessionPort` của service-views (tree) (#46: `session.rename / pin / archive`) nối vào module session của luồng A:
// `detail` = `session.get`, `queueReason` = lý do chờ (bộ máy session), `cancel` = chính command `session.cancel` qua router (cùng kiểm input,
// cùng chuyển trạng thái + huỷ lượt đang chạy — AC-01-06 lưu trữ session đang chạy = huỷ rồi lưu trữ).
import { API_VERSION, ApiFailure, type SessionDetail } from '@aidev/contracts';
import { type KernelRouter, sessionEngine } from '@aidev/kernel';
import type { SessionPort } from '@aidev/service-views';
import type { RouterHost } from './router.ts';

/** Chưa gắn runtime (không có bộ máy session) → `undefined`: rename / pin / archive không được đăng ký. */
export function createSessionPort(router: KernelRouter, dispatch: RouterHost['dispatch']): SessionPort | undefined {
  const engine = sessionEngine(router);
  if (!engine) return undefined;
  let seq = 0;
  return {
    detail(sessionId): SessionDetail | undefined {
      try {
        return engine.detail(sessionId);
      } catch (err) {
        if (err instanceof ApiFailure && err.error.code === 'not_found') return undefined;
        throw err;
      }
    },
    queueReason: (sessionId) => engine.queueReason(sessionId),
    async cancel(sessionId) {
      const res = await dispatch({ apiVersion: API_VERSION, id: `engine-host:cancel:${seq++}`, kind: 'command', name: 'session.cancel', input: { sessionId } });
      if (res && !res.ok) throw new ApiFailure(res.error);
    },
  };
}
