// Phần tóm tắt của kết quả review: số nhận xét theo mức và phần AI có thể chưa xem hết (F10 R20; T-10-61).
import type { ReviewFindingView, ReviewUnseen } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../components/visibleText.ts';
import { severitiesOf } from '../sessions/checks/model.ts';

/** Session bắt đầu từ PR: ghi số nhận xét theo mức, không kết luận thay người review (F10 R20). */
export function Counts({ findings }: { findings: readonly ReviewFindingView[] }) {
  const { t } = useTranslation('f10');
  if (findings.length === 0) return <span className="ck-meta">{t('result.none')}</span>;
  const parts = severitiesOf(findings).map((s) => t('result.count', { count: findings.filter((f) => f.severity === s).length, severity: t(`f03:checks.severity.${s}`) }));
  return <span className="ck-meta">{parts.join(' · ')}</span>;
}

/** Diff không vừa prompt (F07 R1, F10 R20): nói rõ AI có thể chưa xem hết bao nhiêu file, và là file nào. */
export function Unseen({ unseen, text }: { unseen: ReviewUnseen; text: string }) {
  const { t } = useTranslation('f10');
  const rest = unseen.count - unseen.files.length;
  return (
    <details className="ck-context">
      <summary>{text}</summary>
      <ul>
        {unseen.files.map((f, i) => (
          <li key={i}><code><bdi>{visibleName(f)}</bdi></code></li>
        ))}
        {rest > 0 && <li>{t('result.unseenMore', { count: rest })}</li>}
      </ul>
    </details>
  );
}
