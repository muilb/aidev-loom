// So sánh bản trên đĩa với bản khác của cùng workflow: từng dòng khác nhau của workflow và mọi prompt, hiện như tab Thay đổi của session, và
// chọn luôn được ở đây. Dùng cho file đổi ngoài màn soạn (F05 R10, AC-05-13; T-05-31) và bản sửa của AI (R12, AC-05-34; T-05-60).
import { Dialog } from 'radix-ui';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogShell } from '../../../../components/DialogFrame.tsx';
import { hunkLineKinds, hunkLineNumbers } from '../../../sessions/changes/model.ts';
import { visibleCode, visibleName } from '../../../sessions/common/visibleText.ts';
import type { MyDraft } from '../my-drafts.ts';
import { compareDrafts, MAX_SHOWN, type FileDiff } from './line-diff.ts';
import '../../../sessions/changes/changes.css';

/** Nhóm chữ trong f05: hai bản được gọi tên khác nhau. */
export type CompareWords = 'disk' | 'aiEdit';

function FileChanges({ file, words }: { file: FileDiff; words: CompareWords }) {
  const { t } = useTranslation('f05');
  const kinds = hunkLineKinds(file.lines);
  const numbers = hunkLineNumbers(file.lines);
  return (
    <section>
      <h4>{file.path === null ? t('prompts.workflow') : <bdi>{visibleName(file.path)}</bdi>}</h4>
      {file.only !== null && <p className="sh-hint">{t(`${words}.only.${file.only}`)}</p>}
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
  words: CompareWords;
  /** Tên workflow, hiện ở tiêu đề. */
  name?: string;
  /** Điều cần biết trước khi xem từng dòng. */
  notes?: readonly string[];
  /** Các nút sau "Đóng"; `same`: hai bản không khác gì nhau. */
  actions(same: boolean): ReactNode;
}

/** Thân của hộp, đặt trong `Dialog.Root`. */
function CompareBody({ versions: { mine, disk }, words, notes = [], actions }: CompareDialogProps) {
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
      {notes.map((n) => <p key={n} className="sh-warn-line">⚠ {n}</p>)}
      {/* Cuộn được bằng bàn phím. */}
      <div className="sh-dialog-body" tabIndex={0} role="group" aria-label={t('disk.differences')}>
        {files.length === 0 ? <p>{t('disk.same')}</p> : files.map((f) => <FileChanges key={f.path ?? ''} file={f} words={words} />)}
      </div>
      <div className="dlg-actions">
        <Dialog.Close asChild>
          <button type="button" className="sh-btn">
            {t('disk.close')}
          </button>
        </Dialog.Close>
        {actions(files.length === 0)}
      </div>
    </>
  );
}

export function CompareDialog({ open, onClose, onReturnFocus, versions, ...body }: { open: boolean; onClose(): void; onReturnFocus(): void; versions: CompareDialogProps['versions'] | null } & Omit<CompareDialogProps, 'versions'>) {
  const { t } = useTranslation('f05');
  return (
    <Dialog.Root open={open && versions !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogShell className="wf-compare" title={t(`${body.words}.compareTitle`, { name: visibleName(body.name ?? '') })} description={t(`${body.words}.legend`)} onReturnFocus={onReturnFocus}>
        {versions !== null && <CompareBody versions={versions} {...body} />}
      </DialogShell>
    </Dialog.Root>
  );
}
