// Cột bên ô soạn (F05 R5, R11; T-05-29): chọn project để kiểm theo, và bảng bước của bản đang gõ.
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { StepsTable } from '../StepsPreview.tsx';
import type { DraftCheck } from './useDraftCheck.ts';

function CheckProject({ check }: { check: DraftCheck }) {
  const { t } = useTranslation('f05');
  const id = useId();
  return (
    <div>
      <div className="sh-field">
        <label htmlFor={id}>{t('check.project')}</label>
        <select id={id} className="sh-input" aria-describedby={`${id}-hint`} value={check.projectId ?? ''} onChange={(e) => check.setProject(e.target.value || null)}>
          <option value="">{t('check.noProject')}</option>
          {check.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {visibleName(p.name)}
            </option>
          ))}
        </select>
      </div>
      <p id={`${id}-hint`} className="sh-hint">
        {check.projectId === null && t('check.noProjectHint')}
      </p>
    </div>
  );
}

export function CheckPane({ check }: { check: DraftCheck }) {
  const { t } = useTranslation('f05');
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const { steps, old, error } = check;
  return (
    <div ref={panel} tabIndex={-1} className="wf-check">
      <CheckProject check={check} />
      {error !== null && (
        <p className="wf-error" role="alert">
          {t('check.failed', { code: toApiError(error).code })}{' '}
          <button
            type="button"
            className="sh-btn"
            onClick={() => {
              // Kiểm lại được thì nút này biến mất.
              panel.current?.focus();
              check.retry();
            }}
          >
            {t('list.retry')}
          </button>
        </p>
      )}
      <section className="wf-preview" aria-labelledby={titleId}>
        <h3 id={titleId}>{t('f02:preview.summary')}</h3>
        {old && steps === null && <p className="wf-hint">{t('check.noSteps')}</p>}
        {old && steps !== null && <p className="sh-warn-line">⚠ {t('check.oldSteps')}</p>}
        {steps !== null ? <StepsTable steps={steps} /> : !old && error === null && <p role="status">{t('common:status.loading')}</p>}
      </section>
    </div>
  );
}
