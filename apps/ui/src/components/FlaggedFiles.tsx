// Danh sách file PR đổi, file cần xem kỹ đứng trước và có nhãn (F10 R8b, R20). Đường dẫn là chữ của người ngoài.
import { useTranslation } from 'react-i18next';
import { HiddenText } from './HiddenText.tsx';
import './flagged-files.css';

export function FlaggedFiles({ files }: { files: readonly { path: string; flagged: boolean }[] }) {
  const { t } = useTranslation('f10');
  return (
    <ul className="flagged-files" tabIndex={0} aria-label={t('foreign.files')}>
      {files.toSorted((a, b) => Number(b.flagged) - Number(a.flagged)).map((f) => (
        <li key={f.path}><code><HiddenText text={f.path} /></code>{f.flagged && <> <span className="sh-badge" data-tone="warn">{t('foreign.flagged')}</span></>}</li>
      ))}
    </ul>
  );
}
