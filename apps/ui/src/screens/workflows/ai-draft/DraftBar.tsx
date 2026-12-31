// Hàng nút của màn xem bản nháp (F05 R12; T-05-46, T-05-60). Bản sửa của workflow đang lưu phải qua màn so sánh mới nhận được (AC-05-34).
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CompareDialog } from '../editor/disk/CompareDialog.tsx';
import { readField } from '../editor/yaml-text.ts';
import { editOf } from './edited.ts';
import { openErrorText, type OpenDraft } from './useOpenDraft.ts';
import type { AiDraft } from './useDraftReview.ts';
import { useSavedVersion, type SavedVersion } from './useSavedVersion.ts';

export interface DraftBarProps {
  draft: AiDraft;
  /** Bản nháp đủ đúng để mở trong ô soạn. */
  canOpen: boolean;
  /** Đã kiểm xong và không mở được. */
  closed: boolean;
  opened: OpenDraft;
  onClose(): void;
}

function Compare({ draft, version: { saved, refresh }, disabled, opened }: Pick<DraftBarProps, 'draft' | 'opened'> & { version: SavedVersion; disabled: boolean }) {
  const { t } = useTranslation('f05');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const versions = useMemo(() => (saved === null ? null : { mine: editOf(draft, saved), disk: saved }), [draft, saved]);
  const accept = () => {
    setOpen(false);
    if (saved?.hash) opened.accept(draft, { hash: saved.hash });
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className="sh-btn sh-btn-primary"
        disabled={disabled}
        onClick={() => {
          refresh();
          setOpen(true);
        }}
      >
        {t('aiEdit.compare')}
      </button>
      <CompareDialog
        open={open}
        versions={versions}
        words="aiEdit"
        onClose={() => setOpen(false)}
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

export function DraftBar({ draft, canOpen, closed, opened, onClose }: DraftBarProps) {
  const { t } = useTranslation('f05');
  const version = useSavedVersion(readField(draft.yaml, 'id') ?? '');
  const edits = version.saved !== null;
  const disabled = opened.opening || version.pending || !canOpen;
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
        {edits && <Compare draft={draft} version={version} disabled={disabled} opened={opened} />}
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
