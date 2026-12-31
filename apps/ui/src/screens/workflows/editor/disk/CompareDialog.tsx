// "So sánh" bản trên đĩa với bản đang sửa (F05 R10, AC-05-13; T-05-31): từng dòng khác nhau của workflow và mọi prompt, hiện như tab Thay
// đổi của session. Chọn luôn được ở đây.
import { Dialog } from 'radix-ui';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogShell } from '../../../../components/DialogFrame.tsx';
import { hunkLineKinds, hunkLineNumbers } from '../../../sessions/changes/model.ts';
import { visibleCode, visibleName } from '../../../sessions/common/visibleText.ts';
import type { MyDraft } from '../my-drafts.ts';
import { compareDrafts, MAX_SHOWN, type FileDiff } from './line-diff.ts';
import '../../../sessions/changes/changes.css';

function FileChanges({ file }: { file: FileDiff }) {
  const { t } = useTranslation('f05');
  const kinds = hunkLineKinds(file.lines);
  const numbers = hunkLineNumbers(file.lines);
  return (
    <section>
      <h4>{file.path === null ? t('prompts.workflow') : <bdi>{visibleName(file.path)}</bdi>}</h4>
      {file.only !== null && <p className="sh-hint">{t(`disk.only.${file.only}`)}</p>}
      {file.lines.length === 0 ? (
        file.only === null && <p>{t('disk.newlineOnly')}</p>
      ) : (
        <pre className="cg-hunks wf-compare-lines" dir="ltr">
          {file.lines.map((line, i) =>
            kinds[i] === 'hunk' ? (
              <span key={i} className="cg-line cg-hunk" aria-hidden="true">
                {i === 0 ? '' : '⋯\n'}
              </span>
            ) : (
              <span key={i} className={`cg-line cg-${kinds[i] ?? 'ctx'}`} data-no={numbers[i]}>
                {visibleCode(line)}
                {'\n'}
              </span>
            ),
          )}
        </pre>
      )}
      {file.truncated && <p className="sh-hint">{t('disk.truncated', { count: MAX_SHOWN })}</p>}
    </section>
  );
}

export interface CompareDialogProps {
  versions: { mine: MyDraft; disk: MyDraft };
  onLoad(): void;
  onKeep(): void;
}

/** Thân của hộp, đặt trong `Dialog.Root`. */
function CompareBody({ versions: { mine, disk }, onLoad, onKeep }: CompareDialogProps) {
  const { t } = useTranslation('f05');
  const [opened] = useState(disk.hash);
  const files = useMemo(() => compareDrafts(disk, mine), [disk, mine]);
  return (
    <>
      {disk.hash !== opened && (
        <p key={disk.hash} className="sh-warn-line" role="alert">
          ⚠ {t('disk.again')}
        </p>
      )}
      {/* Cuộn được bằng bàn phím. */}
      <div className="sh-dialog-body" tabIndex={0} role="group" aria-label={t('disk.differences')}>
        {files.length === 0 ? <p>{t('disk.same')}</p> : files.map((f) => <FileChanges key={f.path ?? ''} file={f} />)}
      </div>
      <div className="dlg-actions">
        <Dialog.Close asChild>
          <button type="button" className="sh-btn">
            {t('disk.close')}
          </button>
        </Dialog.Close>
        <button type="button" className="sh-btn" onClick={onLoad}>
          {t('disk.load')}
        </button>
        <button type="button" className="sh-btn" onClick={onKeep}>
          {t('disk.keep')}
        </button>
      </div>
    </>
  );
}

export function CompareDialog({ open, onClose, onReturnFocus, versions, ...choices }: { open: boolean; onClose(): void; onReturnFocus(): void; versions: CompareDialogProps['versions'] | null } & Omit<CompareDialogProps, 'versions'>) {
  const { t } = useTranslation('f05');
  return (
    <Dialog.Root open={open && versions !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogShell className="wf-compare" title={t('disk.compareTitle')} description={t('disk.legend')} onReturnFocus={onReturnFocus}>
        {versions !== null && <CompareBody versions={versions} {...choices} />}
      </DialogShell>
    </Dialog.Root>
  );
}
