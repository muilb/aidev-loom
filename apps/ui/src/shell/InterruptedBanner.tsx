// Banner "N session bị gián đoạn khi thoát app" khi mở app (F16 R20). Không tự chạy lại (01 §7.2).
// Phase 1 chỉ có nút Xem; "Chạy tiếp tất cả" / "Tiếp tục tất cả" (R18 paused) từ Phase 2 cùng F03 R1.
//
// Đếm từ cây session đã tải (`session.tree({filter: 'failed'})`, trang đầu): `SessionNode.stateReason = interrupted` +
// `resumable`, không gọi `session.get` từng session. Cây phân trang 50 gốc mỗi thư mục (F01 R11) nên N có thể thiếu.
// Node chưa có hai trường đó (engine cũ, contract: "vắng = client tự gọi session.get") → mới gọi `session.get` cho node đó.
import type { SessionNode, SessionTree } from '@aidev/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../engine/EngineProvider.tsx';
import type { EngineTransport } from '../engine/transport.ts';
import { useShell } from './context.tsx';

type FailedNode = Pick<SessionNode, 'id' | 'state' | 'stateReason' | 'resumable'>;

/** Lệnh màn Sessions đăng ký (`useShortcutCommand`) để lọc "Lỗi" khi bấm Xem với nhiều session. */
export const CMD_SESSIONS_SHOW_FAILED = 'sessions.showFailed';
/** Số session `failed` xét tối đa lúc mở app (giới hạn cả lần gọi `session.get` dự phòng). */
export const INTERRUPTED_SCAN_MAX = 100;

function failedNodes(tree: SessionTree): FailedNode[] {
  const nodes: FailedNode[] = [];
  for (const n of [...tree.loose.roots, ...tree.projects.flatMap((p) => p.roots)]) {
    if (n.state === 'failed') nodes.push(n);
    for (const c of n.children ?? []) if (c.state === 'failed') nodes.push(c);
  }
  return nodes.slice(0, INTERRUPTED_SCAN_MAX);
}

/** Id các session `interrupted` còn chạy tiếp được. Lỗi đọc → không có banner (không chặn mở app). */
export async function findInterrupted(engine: EngineTransport): Promise<string[]> {
  try {
    const nodes = failedNodes(await engine.call('session.tree', { filter: 'failed' }));
    const checked = await Promise.all(
      nodes.map((n) =>
        n.stateReason !== undefined && n.resumable !== undefined
          ? n
          : engine.call('session.get', { sessionId: n.id }).catch(() => null),
      ),
    );
    return checked.flatMap((d) => (d && d.state === 'failed' && d.stateReason === 'interrupted' && d.resumable ? [d.id] : []));
  } catch {
    return [];
  }
}

export function InterruptedBanner() {
  const { t } = useTranslation('f16');
  const engine = useEngine();
  const shell = useShell();
  const [ids, setIds] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let live = true;
    void findInterrupted(engine).then((found) => {
      if (live) setIds(found);
    });
    return () => {
      live = false;
    };
  }, [engine]);

  if (dismissed || ids.length === 0) return null;
  const view = (): void => {
    const [only] = ids;
    if (ids.length === 1 && only) shell.navigate('sessions', only);
    else {
      shell.navigate('sessions');
      shell.runCommand(CMD_SESSIONS_SHOW_FAILED);
    }
  };
  return (
    <section className="shell-banner" aria-labelledby="shell-banner-interrupted">
      <span className="shell-banner-mark" aria-hidden="true">
        {'⚠'}
      </span>
      <p id="shell-banner-interrupted" className="shell-banner-text" role="status">
        {t('interrupted.message', { count: ids.length })}
      </p>
      <button type="button" className="shell-banner-action" onClick={view}>
        {t('interrupted.view')}
      </button>
      <button type="button" className="shell-banner-close" aria-label={t('interrupted.dismiss')} onClick={() => setDismissed(true)}>
        {'✕'}
      </button>
    </section>
  );
}
