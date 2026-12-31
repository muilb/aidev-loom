// Khung "Workflow này được phép" (F05 R12, AC-05-22; T-05-46): app tính từ YAML, không lấy từ lời AI. Việc nào không có cũng nói rõ là không.
import type { WorkflowGrants } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';

export interface AllowedBoxProps {
  /** null = chưa đọc được YAML. */
  grants: WorkflowGrants | null;
  /** Số file prompt, khi chưa đọc được YAML. */
  promptFiles: number;
  /** Vắng = toàn văn nằm ngay bên dưới. */
  onShowText?(): void;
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

export function AllowedBox({ grants, promptFiles, onShowText }: AllowedBoxProps) {
  const { t } = useTranslation('f05');
  const id = useId();
  return (
    <section className="sh-card wf-allowed" aria-labelledby={id}>
      <h3 id={id}>{t('aiDraft.allowed.title')}</h3>
      <ul>
        <Row kind="write" ids={grants?.edits ?? null} />
        <Row kind="pr" ids={grants?.prs ?? null} />
        <Row kind="approval" ids={grants?.approvals ?? null} />
        <li>
          {t('aiDraft.allowed.prompts', { count: grants?.promptFiles.length ?? promptFiles })}{' '}
          {onShowText && (
            <button type="button" className="sh-btn" onClick={onShowText}>
              {t('aiDraft.allowed.showText')}
            </button>
          )}
        </li>
      </ul>
    </section>
  );
}
