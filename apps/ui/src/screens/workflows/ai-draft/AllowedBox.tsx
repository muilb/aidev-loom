// Khung "Workflow này được phép" (F05 R12, AC-05-22; T-05-46): app tính từ YAML, không lấy từ lời AI. Việc nào không có cũng nói rõ là không.
import type { PreviewStep } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';

export interface AllowedBoxProps {
  /** Các bước engine đọc được; null = chưa đọc được. */
  steps: readonly PreviewStep[] | null;
  /** Bước có quyền sửa file; null = chưa biết. */
  writes: readonly string[] | null;
  promptFiles: number;
  onShowText(): void;
}

function Row({ kind, ids }: { kind: 'write' | 'pr' | 'approval'; ids: readonly string[] | null }) {
  const { t } = useTranslation('f05');
  const text = ids === null ? t(`aiDraft.allowed.${kind}.unknown`) : ids.length === 0 ? t(`aiDraft.allowed.${kind}.none`) : t(`aiDraft.allowed.${kind}.some`, { steps: ids.map(visibleName).join(', ') });
  return (
    <li data-allowed={kind} data-some={ids !== null && ids.length > 0 ? 'true' : undefined}>
      {text}
    </li>
  );
}

export function AllowedBox({ steps, writes, promptFiles, onShowText }: AllowedBoxProps) {
  const { t } = useTranslation('f05');
  const id = useId();
  const of = (uses: string) => steps?.filter((s) => s.uses === uses).map((s) => s.id) ?? null;
  return (
    <section className="sh-card wf-allowed" aria-labelledby={id}>
      <h3 id={id}>{t('aiDraft.allowed.title')}</h3>
      <ul>
        <Row kind="write" ids={writes} />
        <Row kind="pr" ids={of('git.pr')} />
        <Row kind="approval" ids={of('approval')} />
        <li>
          {t('aiDraft.allowed.prompts', { count: promptFiles })}{' '}
          <button type="button" className="sh-btn" onClick={onShowText}>
            {t('aiDraft.allowed.showText')}
          </button>
        </li>
      </ul>
    </section>
  );
}
