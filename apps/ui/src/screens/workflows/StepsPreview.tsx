// Khung xem trước của màn Workflows (F05 R5, AC-05-09; T-05-05), chỉ đọc: bảng bước (số thứ tự, tên, loại, ghi chú; T-05-16);
// `on_fail` ghi bằng chữ kèm số lần tối đa, điều kiện `when`, bước tự chèn (`auto`) hiện mờ kèm chữ "tự chèn" (NFR-09).
// Đọc đúng dòng đang chọn (`source`, kể cả dòng bị che). Màn này không nhập tham số nên không gạch bước theo `skipped` (đó
// là theo tham số đang nhập, F02 R6): chỉ hiện điều kiện. Tên, loại bước, `when` là chữ của repo: hiện như dữ liệu.
import type { AgentResolution, PreviewOnFail, PreviewStep, WorkflowSummary } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { HiddenText } from '../../components/HiddenText.tsx';
import { engineQuery } from '../../dialogs/new-session/hooks.ts';
import { reviewerOf } from '../../dialogs/new-session/model.ts';
import { AgentLine } from '../../dialogs/new-session/PreviewPanel.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { visibleName } from '../sessions/common/visibleText.ts';

/** Nhánh khi bước trượt, ghi bằng chữ. `stop` là mặc định nên không ghi. */
export function OnFail({ onFail }: { onFail: PreviewOnFail }) {
  const { t } = useTranslation('f05');
  if (onFail === 'stop') return null;
  return <span className="wf-step-fail">{typeof onFail === 'string' ? t(`step.${onFail}`) : t('step.goto', { step: visibleName(onFail.goto), max: onFail.maxAttempts })}</span>;
}

/** Reviewer của bước `review` (F07 R5): mỗi reviewer một dòng, agent được chọn và lý do bỏ qua như Xem trước của Session mới. */
function Reviewers({ step, agents }: { step: string; agents: readonly AgentResolution[] }) {
  const { t } = useTranslation('f05');
  const mine = agents.flatMap((a) => {
    const r = a.reviewer === undefined ? null : reviewerOf(a.reviewer);
    return r?.step === step ? [{ a, name: t('step.reviewer', { n: r.n, role: a.role }) }] : [];
  });
  if (mine.length === 0) return null;
  return (
    <ul className="wf-step-reviewers">
      {mine.map(({ a, name }) => (
        <AgentLine key={a.reviewer} a={a} name={name} />
      ))}
    </ul>
  );
}

function Step({ s, index, agents, reason }: { s: PreviewStep; index: number; agents: readonly AgentResolution[]; reason: string | undefined }) {
  const { t } = useTranslation('f05');
  return (
    <tr className="wf-step" data-step={s.id} data-auto={s.auto ? 'true' : undefined}>
      <td className="wf-step-no">{index}</td>
      <th scope="row" className="wf-step-name">
        {visibleName(s.id)}
      </th>
      <td className="wf-step-uses">
        <bdi>{visibleName(s.uses)}</bdi>
      </td>
      <td className="wf-step-notes">
        {s.auto && <span className="wf-step-auto">{t('step.auto')}</span>} <OnFail onFail={s.onFail} />
        {s.when !== null && (
          <div>
            {t('step.when')}{' '}
            <code>
              <bdi>{visibleName(s.when)}</bdi>
            </code>
          </div>
        )}
        <Reviewers step={s.id} agents={agents} />
        {reason !== undefined && (
          <div className="wf-hint">
            {t('aiDraft.reason')} <HiddenText text={reason} />
          </div>
        )}
      </td>
    </tr>
  );
}

export interface StepsTableProps {
  steps: readonly PreviewStep[];
  agents?: readonly AgentResolution[];
  /** Bước → lý do AI viết (F05 R12). */
  reasons?: ReadonlyMap<string, string>;
}

/** Bảng bước, dùng cả cho bản đang gõ ở màn soạn (T-05-29): bản đang gõ chưa chọn agent nên không có `agents`. */
export function StepsTable({ steps, agents = [], reasons }: StepsTableProps) {
  const { t } = useTranslation('f05');
  return (
    <>
      <table className="wf-steps" aria-label={t('f02:preview.steps')}>
        <thead className="visually-hidden">
          <tr>
            {(['no', 'name', 'uses', 'notes'] as const).map((c) => (
              <th key={c} scope="col">
                {t(`step.col.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {steps.map((s, i) => (
            <Step key={s.id} s={s} index={i + 1} agents={agents} reason={reasons?.get(s.id)} />
          ))}
        </tbody>
      </table>
      {steps.some((s) => s.auto) && <p className="wf-hint">{t('preview.autoHint')}</p>}
    </>
  );
}

export interface StepsPreviewProps {
  workflow: Pick<WorkflowSummary, 'id' | 'source'>;
  /** Project mà danh sách đang đọc theo; null = đọc không kèm project. */
  projectId: string | null;
}

export function StepsPreview({ workflow: { id, source }, projectId }: StepsPreviewProps) {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  // Khoá cache gồm project, nguồn, id và không giữ dữ liệu của khoá trước: đổi workflow nhanh thì kết quả về muộn của dòng cũ
  // chỉ vào cache của nó. `staleTime: 0`: workflow của project đổi ngoài app → chọn lại là đọc lại.
  const q = useQuery({ ...engineQuery(engine, 'workflow.preview', { id, source, ...(projectId === null ? {} : { projectId }) }), staleTime: 0 });
  const retry = () => {
    // Nút Thử lại biến mất trong lúc đọc lại: giữ focus ở khung này cho người dùng bàn phím.
    panel.current?.focus();
    void q.refetch();
  };
  return (
    <section ref={panel} tabIndex={-1} className="wf-preview" aria-labelledby={titleId}>
      <h3 id={titleId}>{t('f02:preview.summary')}</h3>
      {q.isError && !q.isFetching ? (
        <p className="wf-error" role="alert">
          {t('preview.loadFailed', { code: toApiError(q.error).code })}{' '}
          <button type="button" onClick={retry}>
            {t('list.retry')}
          </button>
        </p>
      ) : q.isError || !q.data ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : (
        <StepsTable steps={q.data.steps} agents={q.data.agents} />
      )}
    </section>
  );
}
