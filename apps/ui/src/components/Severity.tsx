// Mức độ của một finding, dùng chung cho tab Kiểm tra, kết quả check và khối vòng của session.
import type { FindingSeverity } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import './check-row.css';

export function Severity({ level, as: Tag = 'span' }: { level: FindingSeverity; as?: 'span' | 'td' }) {
  const { t } = useTranslation('f03');
  return <Tag className={`ck-sev ck-sev-${level}`}>{t(`checks.severity.${level}`)}</Tag>;
}
