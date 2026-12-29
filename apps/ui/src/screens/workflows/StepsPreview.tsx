// Khung xem trước của màn Workflows (F05 R5, AC-05-09; T-05-05), chỉ đọc: bước đánh số, `on_fail.goto` là mũi tên lùi
// `✕→ <đích>` kèm số lần tối đa, điều kiện `when`, bước tự chèn (`auto`) hiện mờ kèm chữ "tự chèn" (NFR-09).
// Đọc đúng dòng đang chọn (`source`, kể cả dòng bị che). Màn này không nhập tham số nên không gạch bước theo `skipped` (đó
// là theo tham số đang nhập, F02 R6): chỉ hiện điều kiện. Tên, loại bước, `when` là chữ của repo: hiện như dữ liệu.
import type { PreviewOnFail, PreviewStep, WorkflowSummary } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { visibleName } from '../sessions/common/visibleText.ts';

/** Nhánh khi bước trượt: ký hiệu cho mắt, câu đầy đủ cho trình đọc màn hình. `stop` là mặc định nên không ghi. */
export function OnFail({ onFail }: { onFail: PreviewOnFail }) {
  const { t } = useTranslation('f05');
  if (onFail === 'stop') return null;
  if (onFail === 'continue') return <span className="wf-step-note">{t('step.continue')}</span>;
  const step = visibleName(onFail.goto);
  return (
    <span className="wf-step-goto">
      <span aria-hidden="true">
        <span className="wf-step-arrow">✕→ {step}</span> <span className="wf-step-note">{t('step.max', { max: onFail.maxAttempts })}</span>
      </span>
      <span className="visually-hidden">{t('step.goto', { step, max: onFail.maxAttempts })}</span>
    </span>
  );
}

function Step({ s }: { s: PreviewStep }) {
  const { t } = useTranslation('f05');
  return (
    <li className="wf-step" data-step={s.id} data-auto={s.auto ? 'true' : undefined}>
      <div className="wf-step-head">
        <span className="wf-step-name">{visibleName(s.id)}</span>
        {s.auto && <span className="wf-step-auto">{t('step.auto')}</span>}
        <OnFail onFail={s.onFail} />
      </div>
      <div className="wf-step-note">
        <bdi>{visibleName(s.uses)}</bdi>
        {s.when !== null && (
          <>
            {' · '}
            {t('step.when')}{' '}
            <code>
              <bdi>{visibleName(s.when)}</bdi>
            </code>
          </>
        )}
      </div>
    </li>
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
        <>
          <ol className="wf-steps" aria-label={t('f02:preview.steps')}>
            {q.data.steps.map((s) => (
              <Step key={s.id} s={s} />
            ))}
          </ol>
          {q.data.steps.some((s) => s.auto) && <p className="wf-hint">{t('preview.autoHint')}</p>}
        </>
      )}
    </section>
  );
}
