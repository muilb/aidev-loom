// Banner "N session bị gián đoạn khi thoát app" khi mở app (F16 R20). Không tự chạy lại (01 §7.2).
// Phase 1 chỉ có nút Xem; "Chạy tiếp tất cả" / "Tiếp tục tất cả" (R18 paused) từ Phase 2 cùng F03 R1.
//
// Contract hiện chưa có query riêng: lấy session `failed` từ `session.tree({filter: 'failed'})` (trang đầu) rồi
// `session.get` từng cái để đọc `stateReason = interrupted` + `resumable` (SessionNode không có hai trường này).
import type { SessionNode, SessionTree } from '@aidev/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../engine/EngineProvider.tsx';
import type { EngineTransport } from '../engine/transport.ts';
import { useShell } from './context.tsx';

/** Lệnh màn Sessions đăng ký (`useShortcutCommand`) để lọc "Lỗi" khi bấm Xem với nhiều session. */
export const CMD_SESSIONS_SHOW_FAILED = 'sessions.showFailed';
/** Giới hạn số `session.get` lúc mở app. */
export const INTERRUPTED_SCAN_MAX = 100;

function failedIds(tree: SessionTree): string[] {
  const nodes: SessionNode[] = [...tree.loose.roots, ...tree.projects.flatMap((p) => p.roots)];
  const ids: string[] = [];
  for (const n of nodes) {
    if (n.state === 'failed') ids.push(n.id);
    for (const c of n.children ?? []) if (c.state === 'failed') ids.push(c.id);
  }
  return ids.slice(0, INTERRUPTED_SCAN_MAX);
}

/** Id các session `interrupted` còn chạy tiếp được. Lỗi đọc → không có banner (không chặn mở app). */
export async function findInterrupted(engine: EngineTransport): Promise<string[]> {
  try {
    const ids = failedIds(await engine.call('session.tree', { filter: 'failed' }));
    const details = await Promise.all(ids.map((sessionId) => engine.call('session.get', { sessionId }).catch(() => null)));
    return details.flatMap((d) => (d && d.state === 'failed' && d.stateReason === 'interrupted' && d.resumable ? [d.id] : []));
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
