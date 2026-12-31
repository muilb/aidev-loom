// Hàng nút của màn xem bản nháp (F05 R12; T-05-46, T-05-60). Bản sửa của workflow đang lưu phải qua màn so sánh mới nhận được (AC-05-34).
import { useQuery } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { CompareDialog } from '../editor/disk/CompareDialog.tsx';
import { readField } from '../editor/yaml-text.ts';
import { changedSinceAsk } from './edit-file.ts';
import { editOf } from './edited.ts';
import { openErrorText, type OpenDraft } from './useOpenDraft.ts';
import type { AiDraft, DraftReviewState } from './useDraftReview.ts';
import { useSavedVersion, type SavedVersion } from './useSavedVersion.ts';

export interface DraftBarProps {
  /** Chat có bản nháp này. */
  sessionId: string;
  draft: AiDraft;
  review: Pick<DraftReviewState, 'canOpen' | 'lost' | 'recheck'>;
  /** Đã kiểm xong và không mở được. */
  closed: boolean;
  opened: OpenDraft;
  onClose(): void;
}

function Compare({ sessionId, draft, review: { lost, recheck }, version: { saved, readAt, refresh }, disabled, opened }: Pick<DraftBarProps, 'sessionId' | 'draft' | 'review' | 'opened'> & { version: SavedVersion; disabled: boolean }) {
  const { t } = useTranslation('f05');
  // Lần đọc mà hộp phải chờ: bản đó tới màn này rồi mới mở, để hộp hiện ngay bản mới nhất. Kiểm lại cùng lúc, vì luật so với bản đang lưu.
  const [from, setFrom] = useState<number | null>(null);
  const close = () => setFrom(null);
  const button = useRef<HTMLButtonElement>(null);
  const versions = useMemo(() => (saved === null ? null : { mine: editOf(draft, saved), disk: saved }), [draft, saved]);
  const chat = useQuery(engineQuery(useEngine(), 'session.get', { sessionId }));
  const stale = saved?.hash != null && changedSinceAsk(readField(draft.yaml, 'id') ?? '', saved.hash, chat.data?.attachments);
  const accept = () => {
    close();
    if (saved?.hash) opened.accept(draft, { hash: saved.hash });
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className="sh-btn sh-btn-primary"
        disabled={disabled}
        onClick={() => void Promise.all([refresh(), recheck()]).then(([at]) => setFrom(at))}
      >
        {t('aiEdit.compare')}
      </button>
      <CompareDialog
        open={from !== null && readAt >= from && !disabled}
        versions={versions}
        words="aiEdit"
        name={readField(saved?.yaml ?? '', 'title') ?? readField(draft.yaml, 'id') ?? ''}
        notes={[...(stale ? [t('aiEdit.stale')] : []), ...lost]}
        onClose={close}
        onReturnFocus={() => button.current?.focus()}
        actions={(same) =>
          !same && (
            <button type="button" className="sh-btn sh-btn-primary" onClick={accept}>
              {t('aiEdit.accept')}
            </button>
          )
        }
      />
    </>
  );
}

export function DraftBar({ sessionId, draft, review, closed, opened, onClose }: DraftBarProps) {
  const { t } = useTranslation('f05');
  const version = useSavedVersion(readField(draft.yaml, 'id') ?? '');
  const edits = version.saved !== null;
  const disabled = opened.opening || version.pending || !review.canOpen;
  const why = closed ? 'wf-draft-closed' : undefined;
  return (
    <>
      {opened.error !== null && (
        <p className="sh-error-line" role="alert">
          {openErrorText(t, opened.error)}
        </p>
      )}
      <div className="wf-draft-bar">
        <button type="button" className="sh-btn" onClick={onClose}>
          {t('aiDraft.back')}
        </button>
        <button type="button" className={edits ? 'sh-btn' : 'sh-btn sh-btn-primary'} disabled={disabled} aria-describedby={why} onClick={() => opened.open(draft)}>
          {t(edits ? 'aiEdit.openNew' : 'aiDraft.open')}
        </button>
        {edits && <Compare sessionId={sessionId} draft={draft} review={review} version={version} disabled={disabled} opened={opened} />}
        {closed ? (
          <p id="wf-draft-closed" className="sh-hint">
            {t('aiDraft.cannotOpen')}
          </p>
        ) : (
          edits && <p className="sh-hint">{t('aiEdit.about')}</p>
        )}
      </div>
    </>
  );
}
