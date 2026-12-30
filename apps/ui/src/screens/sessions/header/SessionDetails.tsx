// "Chi tiết" của header (F03 R1a): phần không nằm trên hai dòng, và bản đầy đủ của chữ có thể bị cắt (tiêu đề, branch).
import { CHAT_WORKFLOW_ID, type SessionDetail, type StepView } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { SentAttachments } from '../../../components/attachments/index.ts';
import { visibleCode } from '../common/visibleText.ts';
import { STEP_STATE_LABEL } from '../steps/model.ts';
import { GitLine } from './GitLine.tsx';

export function SessionDetails({ id, session, steps }: { id: string; session: SessionDetail; steps: readonly StepView[] | null }) {
  const { t } = useTranslation('f03');
  const { budget, usage, request } = session;
  return (
    <div id={id} className="sh-details" role="region" aria-label={t('header.details')} tabIndex={0}>
      <dl>
        <dt>{t('header.titleInput')}</dt>
        <dd>{session.title}</dd>
        {request !== null && request.trim() !== '' && (
          <>
            <dt>{t('header.request')}</dt>
            <dd className="sh-request-full">
              {visibleCode(request)}
              {/* Đính kèm theo yêu cầu (F18 R22); của chat thì ở từng tin trong hội thoại. */}
              {session.attachments && session.workflow.id !== CHAT_WORKFLOW_ID && <SentAttachments files={session.attachments} />}
            </dd>
          </>
        )}
        {session.git && (
          <>
            <dt>{t('header.git.branch')}</dt>
            <dd>
              <GitLine session={session} git={session.git} />
            </dd>
          </>
        )}
        {budget.decisions !== undefined && usage.decision !== undefined && (
          <>
            <dt>{t('header.jevHint')}</dt>
            <dd>{t('header.jev', { used: usage.decision.calls, max: budget.decisions.calls })}</dd>
          </>
        )}
        {steps !== null && steps.length > 0 && (
          <>
            <dt>{t('steps.label')}</dt>
            <dd>
              <ol className="sh-steps">
                {steps.map((s) => (
                  <li key={s.stepId}>
                    {s.stepId} <code>{s.uses}</code>
                    {s.auto && ` · ${t('steps.auto')}`} · {t(STEP_STATE_LABEL[s.state])}
                  </li>
                ))}
              </ol>
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}
