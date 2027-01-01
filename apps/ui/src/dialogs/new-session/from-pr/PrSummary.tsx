// PR đã chọn (F02 R7b): thay cho dòng base. Submodule và file LFS không được tải vào worktree nên phải báo (F10 R18).
import { useTranslation } from 'react-i18next';
import { HiddenText } from '../../../components/HiddenText.tsx';
import { PrLink } from '../../../components/PrLink.tsx';
import { PrTags } from './PrPicker.tsx';
import type { FromPr } from './useFromPr.ts';

export function PrSummary({ pr: { prUrl = '', source, reading, error, reload }, onOther, onDropCard }: { pr: FromPr; onOther(): void; onDropCard: (() => void) | undefined }) {
  const { t } = useTranslation('f10');
  return (
    <>
      {source ? (
        <>
          <p><strong>#{source.number}</strong> <HiddenText text={source.title} /> <PrTags pr={source} /></p>
          <p className="ns-hint">
            <HiddenText text={source.author} /> · <code title={source.headSha}>{source.headSha.slice(0, 7)}</code> → <code><HiddenText text={source.targetBranch} /></code> · {t('start.commits', { count: source.commits })} · {t('start.files', { count: source.changedFiles })}
          </p>
          {source.submodules && <p className="ns-warn" role="note">{t('start.submodules')}</p>}
          {source.lfs && <p className="ns-warn" role="note">{t('start.lfs')}</p>}
        </>
      ) : null}
      <p><PrLink url={source?.prUrl ?? prUrl} /></p>
      {error !== null && <p className="ns-error" role="alert">{t(`reason.${error}`)}</p>}
      <div className="fp-line">
        <button type="button" className="sh-btn" disabled={reading} onClick={reload}>{t('picker.reload')}</button>
        {onDropCard && <button type="button" className="sh-btn" onClick={onDropCard}>{t('start.dropCard')}</button>}
        <button type="button" className="sh-btn" onClick={onOther}>{t('start.other')}</button>
        <span className="ns-hint" role="status">{reading && t('picker.reading')}</span>
      </div>
    </>
  );
}
