// Xem trước (F02 R6): bước (bước có `when` sai bị gạch theo tham số đang nhập), agent đã resolve (hiển thị nguyên văn,
// AC-02-06), budget, Jev bật / tắt của project, mức cô lập.
import type { AgentResolution, WorkflowPreview } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';

function AgentLine({ a }: { a: AgentResolution }) {
  const { t } = useTranslation('f02');
  return (
    <li>
      {a.selected ? t('preview.agent', { role: a.role, provider: a.selected.provider, model: a.selected.model }) : t('preview.agentNone', { role: a.role })}
      {a.skipped.map((s) => (
        <span key={`${s.ref.provider}/${s.ref.model}`} className="ns-hint ns-skip">
          {t('preview.skipped', { provider: s.ref.provider, model: s.ref.model, reason: t(`skipReason.${s.reason}`) })}
        </span>
      ))}
    </li>
  );
}

function Budget({ budget }: { budget: WorkflowPreview['budget'] }) {
  const { t, i18n } = useTranslation('f02');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const base = { tokens: nf.format(budget.tokens), turns: nf.format(budget.turns) };
  return <>{budget.minutes === null ? t('preview.budgetValue', base) : t('preview.budgetValueMinutes', { ...base, minutes: nf.format(budget.minutes) })}</>;
}

export function PreviewPanel({ preview, pending, errorCode }: { preview: WorkflowPreview | undefined; pending: boolean; errorCode: string | undefined }) {
  const { t } = useTranslation('f02');
  return (
    <details className="ns-preview">
      <summary>{t('preview.summary')}</summary>
      {errorCode !== undefined ? (
        <p className="ns-error">{t('error.load', { code: errorCode })}</p>
      ) : pending || !preview ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : (
        <dl>
          <dt>{t('preview.steps')}</dt>
          <dd>
            <ol className="ns-steps">
              {preview.steps.map((s) => (
                <li key={s.id}>
                  {s.skipped ? (
                    <>
                      <s>{s.id}</s> <span className="visually-hidden">{t('preview.stepSkipped')}</span>
                    </>
                  ) : (
                    s.id
                  )}
                </li>
              ))}
            </ol>
          </dd>
          <dt>{t('preview.agents')}</dt>
          <dd>
            <ul>
              {preview.agents.map((a) => (
                <AgentLine key={a.role} a={a} />
              ))}
            </ul>
          </dd>
          <dt>{t('preview.budget')}</dt>
          <dd>
            <Budget budget={preview.budget} />
          </dd>
          <dt>{t('preview.jev')}</dt>
          <dd>{t(`preview.jevState.${preview.decisions}`)}</dd>
          <dt>{t('preview.isolation')}</dt>
          <dd>{t(`isolation.${preview.isolationLevel}`)}</dd>
        </dl>
      )}
    </details>
  );
}
