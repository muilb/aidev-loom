// Khung "Workflow này được phép" (F05 R12, AC-05-22; T-05-46): app tính từ YAML, không lấy từ lời AI. Việc nào không có cũng nói rõ là không.
import type { PreviewStep, WorkflowGrants } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';

export interface AllowedBoxProps {
  /** null = chưa đọc được YAML. */
  grants: WorkflowGrants | null;
  /** Bảng bước của cùng lần kiểm, để biết bước nào có `when`. */
  steps: readonly PreviewStep[] | null;
  /** Số file prompt, khi chưa đọc được YAML. */
  promptFiles: number;
  /** Vắng = toàn văn nằm ngay bên dưới. */
  onShowText?(): void;
}

type StepKind = 'write' | 'pr' | 'approval' | 'check';

function Row({ kind, names }: { kind: StepKind | 'command' | 'skill'; names: readonly string[] | null }) {
  const { t } = useTranslation('f05');
  const text = names === null ? t(`aiDraft.allowed.${kind}.unknown`) : names.length === 0 ? t(`aiDraft.allowed.${kind}.none`) : t(`aiDraft.allowed.${kind}.some`, { names: names.map(visibleName).join(', ') });
  return (
    <li data-allowed={kind} data-some={names !== null && names.length > 0 ? 'true' : undefined}>
      {text}
    </li>
  );
}

/** Bước duyệt, bước kiểm tra có `when` thì có thể bị bỏ qua: nói riêng, để không ai tưởng chắc chắn sẽ chạy. */
function GuardRows({ kind, ids, steps }: { kind: 'approval' | 'check'; ids: readonly string[] | null; steps: AllowedBoxProps['steps'] }) {
  const { t } = useTranslation('f05');
  const maybe = (ids ?? []).filter((id) => steps?.some((s) => s.id === id && s.when !== null));
  const always = ids?.filter((id) => !maybe.includes(id)) ?? null;
  return (
    <>
      {(maybe.length === 0 || always?.length !== 0) && <Row kind={kind} names={always} />}
      {maybe.length > 0 && (
        <li data-allowed={kind} data-some="true">
          {t(`aiDraft.allowed.${kind}.maybe`, { names: maybe.map(visibleName).join(', ') })}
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
        <Row kind="write" names={grants?.edits ?? null} />
        <Row kind="pr" names={grants?.prs ?? null} />
        <GuardRows kind="approval" ids={grants?.approvals ?? null} steps={steps} />
        <GuardRows kind="check" ids={grants?.checks ?? null} steps={steps} />
        <Row kind="command" names={grants?.commands?.map((c) => `/${c}`) ?? null} />
        {grants?.skills === 'all' ? <li data-allowed="skill" data-some="true">{t('aiDraft.allowed.skill.all')}</li> : <Row kind="skill" names={grants?.skills ?? null} />}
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
