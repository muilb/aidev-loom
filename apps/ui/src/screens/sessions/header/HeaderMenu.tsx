// Menu "⋯" của header (F03 R1a, R1d): cùng mục, hộp xác nhận và lệnh với menu của dòng session trong cây (F01 R8).
import type { SessionDetail, SessionNode } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNewSessionDialog } from '../../../dialogs/new-session/index.ts';
import { TreeOverlays, type Overlay } from '../tree/TreeOverlays.tsx';
import { useTreeCommands } from '../tree/useTreeCommands.ts';

/** Phần của `SessionNode` mà menu cần, lấy từ session đang mở. */
function nodeOf(s: SessionDetail): SessionNode {
  const { id, seq, title, state, stateReason, waitingFor, queueReason, resumable, pinned, archived, updatedAt } = s;
  return {
    id, seq, title, state, stateReason, waitingFor, queueReason, resumable, pinned, archived, updatedAt,
    workflowId: s.workflow.id, workflowTitle: s.workflow.title, childCount: 0, needsYouDescendant: false,
    branch: s.git?.branch ?? null, prUrl: s.git?.prUrl ?? null,
  };
}

export function HeaderMenu({ session, onOpenInNewWindow }: { session: SessionDetail; onOpenInNewWindow: ((sessionId: string) => void) | undefined }) {
  const { t } = useTranslation('f03');
  const button = useRef<HTMLButtonElement>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const commands = useTreeCommands();
  const { open } = useNewSessionDialog();
  const show = () => {
    const r = button.current?.getBoundingClientRect();
    setOverlay({ type: 'menu', node: nodeOf(session), at: { x: r?.left ?? 0, y: r?.bottom ?? 0 } });
  };
  return (
    <>
      <button ref={button} type="button" className="sh-btn" aria-haspopup="menu" aria-expanded={overlay?.type === 'menu'} aria-label={t('header.more')} title={t('header.more')} onClick={show}>
        <span aria-hidden="true">⋯</span>
      </button>
      {commands.error && (
        <span className="sh-error" role="alert">
          {t('header.actionFailed', { code: commands.error.code })}
        </span>
      )}
      <TreeOverlays
        overlay={overlay}
        setOverlay={setOverlay}
        commands={commands}
        {...(onOpenInNewWindow ? { onOpenInNewWindow: (n: SessionNode) => onOpenInNewWindow(n.id) } : {})}
        onRerun={open}
        refocus={() => button.current?.focus()}
      />
    </>
  );
}
