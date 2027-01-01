// Kit đã đổi sau khi AI đọc (F05 R14, AC-05-32; T-05-56): nói đúng file nào, người dùng chọn đọc lại kit hay làm tiếp.
import type { WorkflowKitList } from '@aidev/contracts';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import type { KitChat } from '../ai-draft/draft-context.ts';
import { KitAskButton } from './KitAskButton.tsx';
import type { KitProgress } from './useKitProgress.ts';

export function KitChanged({ at, progress, list, chat, onDone }: { at: Ref<HTMLElement>; /** Câu báo sắp mất, cùng nút vừa bấm. */ onDone(): void; progress: KitProgress; list: WorkflowKitList; chat: KitChat }) {
  const { t } = useTranslation('f05');
  const { changed, keepGoing } = progress;
  if (changed.length === 0) return null;
  return (
    <section ref={at} tabIndex={-1} className="wf-aikit-changed" aria-label={t('aiKit.changedTitle')}>
      <p className="sh-warn-line">⚠ {t('aiKit.changedTitle')}</p>
      <ul>
        {changed.map(({ path, now }) => (
          <li key={path}>{t(`aiKit.fileNow.${now}`, { file: visibleCode(path) })}</li>
        ))}
      </ul>
      <p className="sh-hint">{t('aiKit.changedHint')}</p>
      <div className="wf-aikit-place">
        <KitAskButton chat={chat} again={list.workflows.filter((w) => progress.of(w.id).state !== 'skipped').flatMap((w) => w.files)} />
        <button type="button" className="sh-btn" disabled={keepGoing.pending} onClick={() => keepGoing.run(onDone)}>
          {t('aiKit.keepGoing')}
        </button>
      </div>
      {keepGoing.error !== null && (
        <p className="sh-error-line" role="alert">
          {t('aiKit.progressFailed', { code: toApiError(keepGoing.error).code })}
        </p>
      )}
    </section>
  );
}
