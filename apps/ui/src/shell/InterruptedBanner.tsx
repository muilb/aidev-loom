// Banner khi mở lại app (F16 R20): "N session bị gián đoạn khi thoát app [Chạy tiếp tất cả] [Xem]" và, trong cùng
// banner, "N session tạm dừng khi thoát app [Tiếp tục tất cả]" (R18). Không tự chạy lại (01 §7.2). Chạy tiếp =
// `session.resume` từng session từ bước đang dở, qua scheduler; session lỗi có một dòng riêng, không chặn session khác.
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShell } from './context.tsx';
import type { StopKind } from './resumable-sessions.ts';
import { useStoppedSessions, type StoppedItem } from './useStoppedSessions.ts';

/** Lệnh màn Sessions đăng ký (`useShortcutCommand`) để lọc "Lỗi" khi bấm Xem với nhiều session. */
export const CMD_SESSIONS_SHOW_FAILED = 'sessions.showFailed';

interface GroupProps {
  text: string;
  action: string;
  items: readonly StoppedItem[];
  onResume(): void;
  onOpen(id: string): void;
  children?: ReactNode;
}

function Group({ text, action, items, onResume, onOpen, children }: GroupProps) {
  const { t } = useTranslation('f16');
  if (items.length === 0) return null;
  const failed = items.filter((s) => s.error !== null);
  return (
    <div className="shell-banner-group">
      <div className="shell-banner-row">
        <p className="shell-banner-text" role="status">
          {text}
        </p>
        <button type="button" className="shell-banner-action" disabled={items.every((s) => s.busy)} onClick={onResume}>
          {action}
        </button>
        {children}
      </div>
      {failed.length > 0 ? (
        <ul className="shell-banner-failures" role="alert">
          {failed.map((s) => (
            <li key={s.id}>
              <button type="button" className="shell-banner-link" onClick={() => onOpen(s.id)}>
                {s.title}
              </button>{' '}
              {t('interrupted.resumeFailed', { code: s.error?.code })}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function InterruptedBanner() {
  const { t } = useTranslation('f16');
  const shell = useShell();
  const { items, resumeAll } = useStoppedSessions();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed || items.length === 0) return null;

  const of = (kind: StopKind) => items.filter((s) => s.kind === kind);
  const interrupted = of('interrupted');
  const paused = of('paused');
  const open = (id: string): void => shell.navigate('sessions', id);
  const view = (): void => {
    const [only] = interrupted;
    if (interrupted.length === 1 && only) open(only.id);
    else {
      shell.navigate('sessions');
      shell.runCommand(CMD_SESSIONS_SHOW_FAILED);
    }
  };
  return (
    <section className="shell-banner" aria-label={t('interrupted.label')}>
      <span className="shell-banner-mark" aria-hidden="true">
        {'⚠'}
      </span>
      <div className="shell-banner-groups">
        <Group
          text={t('interrupted.message', { count: interrupted.length })}
          action={t('interrupted.resumeAll')}
          items={interrupted}
          onResume={() => resumeAll('interrupted')}
          onOpen={open}
        >
          <button type="button" className="shell-banner-action" onClick={view}>
            {t('interrupted.view')}
          </button>
        </Group>
        <Group
          text={t('interrupted.pausedMessage', { count: paused.length })}
          action={t('interrupted.continueAll')}
          items={paused}
          onResume={() => resumeAll('paused')}
          onOpen={open}
        />
      </div>
      <button type="button" className="shell-banner-close" aria-label={t('interrupted.dismiss')} onClick={() => setDismissed(true)}>
        {'✕'}
      </button>
    </section>
  );
}
