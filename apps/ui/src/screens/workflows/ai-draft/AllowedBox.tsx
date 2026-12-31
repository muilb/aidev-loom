// Khung "Workflow này được phép" (F05 R12, AC-05-22; T-05-46): app tính từ YAML, không lấy từ lời AI. Việc nào không có cũng nói rõ là không.
import type { PreviewStep, WorkflowGrants } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';

export interface AllowedBoxProps {
  /** null = chưa đọc được YAML. */
  grants: WorkflowGrants | null;
  /** Bảng bước của cùng lần kiểm, để biết bước duyệt nào có `when`. */
  steps: readonly PreviewStep[] | null;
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

/** Bước duyệt có `when` thì có thể bị bỏ qua: nói riêng, để không ai tưởng app chắc chắn sẽ dừng. */
function ApprovalRows({ ids, steps }: { ids: readonly string[] | null; steps: AllowedBoxProps['steps'] }) {
  const { t } = useTranslation('f05');
  const maybe = (ids ?? []).filter((id) => steps?.some((s) => s.id === id && s.when !== null));
  const always = ids?.filter((id) => !maybe.includes(id)) ?? null;
  return (
    <>
      {(maybe.length === 0 || always?.length !== 0) && <Row kind="approval" ids={always} />}
      {maybe.length > 0 && (
        <li data-allowed="approval" data-some="true">
          {t('aiDraft.allowed.approval.maybe', { steps: maybe.map(visibleName).join(', ') })}
        </li>
      )}
    </>
  );
}

export function AllowedBox({ grants, steps, promptFiles, onShowText }: AllowedBoxProps) {
  const { t } = useTranslation('f05');
  const id = useId();
  return (
    <section className="sh-card wf-allowed" aria-labelledby={id}>
      <h3 id={id}>{t('aiDraft.allowed.title')}</h3>
      <ul>
        <Row kind="write" ids={grants?.edits ?? null} />
        <Row kind="pr" ids={grants?.prs ?? null} />
        <ApprovalRows ids={grants?.approvals ?? null} steps={steps} />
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
