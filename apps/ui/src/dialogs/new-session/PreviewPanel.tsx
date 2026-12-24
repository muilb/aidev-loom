// Xem trước (F02 R6, R6b): bước (bước có `when` sai bị gạch theo tham số đang nhập), agent đã resolve (hiển thị
// nguyên văn, AC-02-06), budget đặt được (token, phút; ≤ trần; lượt chỉ xem), base và ràng buộc nhóm (R7, `base.tsx`), Jev bật / tắt của project, mức cô lập.
import { SESSION_BUDGET_HARD_CAP, type AgentResolution, type PreviewNotice, type WorkflowPreview } from '@aidev/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { UnscopedBadge } from '../../components/UnscopedBadge.tsx';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { visibleName } from '../../screens/sessions/common/visibleText.ts';
import { BaseField, TeamRules, previewNotices, type BaseFieldProps } from './base.tsx';
import { BUDGET_FIELDS, budgetText, type BudgetCheck, type BudgetDraft, type BudgetField } from './budget.ts';

export function AgentLine({ a }: { a: AgentResolution }) {
  const { t } = useTranslation('f02');
  return (
    <li>
      {a.selected ? t('preview.agent', { role: a.role, provider: a.selected.provider, model: a.selected.model }) : t('preview.agentNone', { role: a.role })}
      {a.selected && a.unscoped && <UnscopedBadge />}
      {a.skipped.map((s) => (
        <span key={`${s.ref.provider}/${s.ref.model}`} className="ns-hint ns-skip">
          {t('preview.skipped', { provider: s.ref.provider, model: s.ref.model, reason: t(`skipReason.${s.reason}`) })}
        </span>
      ))}
    </li>
  );
}

/**
 * Lưu ý kèm chi tiết của engine (T-06-33): không chặn. Tên bước / file / nhãn là chữ của repo: hiện như dữ liệu, ký tự
 * vô hình thành dạng thấy được.
 */
export function NoticeLine({ n }: { n: PreviewNotice }) {
  const { t } = useTranslation('f02');
  if (n.code === 'max_turns_unsupported') return <>{t('notice.maxTurns', { step: visibleName(n.stepId), provider: n.provider })}</>;
  if (n.code === 'unknown_decide_label') {
    return <>{t('notice.decideLabel', { step: visibleName(n.stepId), decide: visibleName(n.decideStepId), label: visibleName(n.label) })}</>;
  }
  if (n.code === 'pr_without_approval') return <>{t('notice.prWithoutApproval', { step: visibleName(n.stepId) })}</>;
  const more = n.total - n.files.length;
  return (
    <>
      {t('notice.sanitized', { count: n.total })}
      <ul className="ns-files">
        {n.files.map((f) => (
          <li key={f}>
            <bdi>{visibleName(f)}</bdi>
          </li>
        ))}
        {more > 0 && <li>{t('notice.sanitizedMore', { count: more })}</li>}
      </ul>
    </>
  );
}

/** Bản sẽ chạy (plan F05 §11.5): nguồn, và commit đã đọc khi là workflow của project; `source` + `hash` gửi ở `expectedWorkflow`. */
function VersionLine({ w }: { w: NonNullable<WorkflowPreview['workflow']> }) {
  const { t } = useTranslation('f02');
  return (
    <span className="ns-hint">
      {' · '}
      {t('version.label', { source: t(`source.${w.source}`) })}
      {w.source === 'project' && w.configSha !== null && <code title={w.configSha}> {t('version.commit', { sha: w.configSha.slice(0, 12) })}</code>}
    </span>
  );
}

function useNumberFormat() {
  const { i18n } = useTranslation('f02');
  return new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
}

export interface BudgetFormProps {
  id: string;
  preview: WorkflowPreview;
  draft: BudgetDraft;
  errors: BudgetCheck['errors'];
  onChange(f: BudgetField, v: string): void;
}

/** R6b: ô token và phút, mặc định của workflow; lỗi tại trường khi sai hoặc vượt trần. Lượt chỉ hiển thị. */
function BudgetForm({ id, preview, draft, errors, onChange }: BudgetFormProps) {
  const { t } = useTranslation('f02');
  const nf = useNumberFormat();
  // Trần lượt đã ở mức tối đa của app → Settings không nâng thêm được, chỉ còn cách sửa workflow.
  const turnsCapFixed = preview.budgetCap.turns >= SESSION_BUDGET_HARD_CAP.turns;
  return (
    <div className="ns-budget">
      {BUDGET_FIELDS.map((f) => {
        const cap = preview.budgetCap[f];
        const err = errors[f];
        const hintId = `${id}-${f}-hint`;
        const errId = `${id}-${f}-error`;
        return (
          <div key={f} className="ns-field ns-budget-field">
            <label htmlFor={`${id}-${f}`}>{t(`budget.${f}`)}</label>
            <input
              id={`${id}-${f}`}
              type="text"
              inputMode="numeric"
              value={budgetText(draft, preview.budget, f)}
              placeholder={preview.budget[f] === null ? t('budget.unlimited') : undefined}
              aria-invalid={err !== undefined}
              aria-describedby={err === undefined ? hintId : `${errId} ${hintId}`}
              onChange={(e) => onChange(f, e.target.value)}
            />
            {err !== undefined && (
              <span id={errId} className="ns-error">
                {t(`budget.${err}`, { cap: cap === null ? '' : nf.format(cap) })}
              </span>
            )}
            <span id={hintId} className="ns-hint">
              {cap === null ? t('budget.noCap') : t('budget.cap', { cap: nf.format(cap) })}
            </span>
          </div>
        );
      })}
      <p className="ns-hint">{t('budget.turns', { turns: nf.format(preview.budget.turns) })}</p>
      {errors.turns !== undefined && <p className="ns-error">{t(turnsCapFixed ? 'budget.turnsOverMax' : 'budget.turnsOver', { cap: nf.format(preview.budgetCap.turns) })}</p>}
    </div>
  );
}

export interface PreviewPanelProps {
  preview: WorkflowPreview | undefined;
  pending: boolean;
  errorCode: string | undefined;
  budget: Omit<BudgetFormProps, 'preview'>;
  /** null = không có base (không project, hoặc workflow không có worktree). */
  base: BaseFieldProps | null;
}

export function PreviewPanel({ preview, pending, errorCode, budget, base }: PreviewPanelProps) {
  const { t } = useTranslation('f02');
  const details = useRef<HTMLDetailsElement>(null);
  // Budget sai (cả khi workflow khai vượt trần, chưa sửa ô nào) → mở phần này để thấy lỗi; người dùng vẫn đóng lại được.
  const budgetInvalid = Object.keys(budget.errors).length > 0;
  useEffect(() => {
    if (budgetInvalid && details.current) details.current.open = true;
  }, [budgetInvalid]);
  const notices = preview ? previewNotices(preview) : [];
  const engineNotices = preview?.notices ?? [];
  const count = notices.length + engineNotices.length;
  return (
    <details ref={details} className="ns-preview">
      <summary>
        {t('preview.summary')}
        {preview?.workflow && <VersionLine w={preview.workflow} />}
        {count > 0 && <span className="ns-warn"> · {t('preview.notices', { n: count })}</span>}
      </summary>
      {base && <BaseField {...base} />}
      {notices.map((n) => (
        <p key={n} className="ns-warn" role="note">
          {t(`notice.${n}`)}
        </p>
      ))}
      {engineNotices.map((n, i) => (
        <div key={i} className="ns-warn" role="note">
          <NoticeLine n={n} />
        </div>
      ))}
      {base?.error !== undefined ? null : errorCode !== undefined ? (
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
            <BudgetForm {...budget} preview={preview} />
          </dd>
          {preview.teamRestrictions && (
            <>
              <dt>{t('team.label')}</dt>
              <dd>
                <TeamRules restrict={preview.teamRestrictions} />
              </dd>
            </>
          )}
          <dt>{t('preview.jev')}</dt>
          <dd>{t(`preview.jevState.${preview.decisions}`)}</dd>
          <dt>{t('preview.isolation')}</dt>
          <dd>{t(`isolation.${preview.isolationLevel}`)}</dd>
        </dl>
      )}
    </details>
  );
}
