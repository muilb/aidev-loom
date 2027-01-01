// Khung hỏi khi file đổi ngoài màn soạn mà đang sửa dở (F05 R10, AC-05-13; T-05-31). Nằm ngay trên ô soạn, không phải hộp thoại: người
// dùng đang gõ thì con trỏ vẫn ở ô soạn, trình đọc màn hình tự đọc câu báo.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SaveWorkflow } from '../useSaveWorkflow.ts';
import type { WorkflowDraftState } from '../useWorkflowDraft.ts';
import { CompareDialog } from './CompareDialog.tsx';
import { useDiskChange } from './useDiskChange.ts';

export interface DiskChangeBoxProps {
  state: WorkflowDraftState;
  save: SaveWorkflow;
  /** Đã chọn xong, khung này mất: đặt lại focus. */
  onResolved(): void;
}

export function DiskChangeBox({ state, save, onResolved }: DiskChangeBoxProps) {
  const { t } = useTranslation('f05');
  const { versions, notice, load, keep } = useDiskChange(state, save);
  const [comparing, setComparing] = useState(false);
  const compare = useRef<HTMLButtonElement>(null);
  const choose = (run: () => void) => () => {
    run();
    setComparing(false);
    onResolved();
  };
  // Hết chuyện để hỏi trong lúc đang so sánh (file trở lại như cũ): lần hỏi sau không tự mở hộp so sánh.
  if (comparing && versions === null) setComparing(false);
  return (
    <>
      <div role="status" className="wf-disk-notice">{notice !== null && <p className="sh-hint">{t(`disk.${notice}`)}</p>}</div>
      {versions !== null && (
        <section className="wf-disk" aria-label={t('disk.title')}>
          <p key={versions.disk.hash} role="alert" className="sh-warn-line">
            ⚠ {t('disk.changed')}
          </p>
          <p>{t('disk.about')}</p>
          <div className="wf-disk-actions">
            <button type="button" className="sh-btn" onClick={choose(load)}>
              {t('disk.load')}
            </button>
            <button type="button" className="sh-btn" onClick={choose(keep)}>
              {t('disk.keep')}
            </button>
            <button ref={compare} type="button" className="sh-btn" onClick={() => setComparing(true)}>
              {t('disk.compare')}
            </button>
          </div>
        </section>
      )}
      <CompareDialog
        open={comparing}
        versions={versions}
        onClose={() => setComparing(false)}
        words="disk"
        actions={() => (
          <>
            <button type="button" className="sh-btn" onClick={choose(load)}>
              {t('disk.load')}
            </button>
            <button type="button" className="sh-btn" onClick={choose(keep)}>
              {t('disk.keep')}
            </button>
          </>
        )}
        onReturnFocus={() => (compare.current ? compare.current.focus() : onResolved())}
      />
    </>
  );
}
