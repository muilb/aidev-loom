// Xem trước (F02 R6, R6b): bước (bước có `when` sai bị gạch theo tham số đang nhập), agent đã resolve (hiển thị
// nguyên văn, AC-02-06), budget đặt được (token, phút; ≤ trần; lượt chỉ xem), base và ràng buộc nhóm (R7, `base.tsx`), Jev bật / tắt của project, mức cô lập.
import { SESSION_BUDGET_HARD_CAP, type AgentResolution, type ApiError, type PreviewNotice, type WorkflowPreview } from '@aidev/contracts';
import type { TFunction } from 'i18next';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CountInput } from '../../components/CountInput.tsx';
import { UnscopedBadge } from '../../components/UnscopedBadge.tsx';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { visibleName } from '../../screens/sessions/common/visibleText.ts';
import { BaseField, TeamRules, previewNotices, type BaseFieldProps } from './base.tsx';
import { reviewerOf } from './model.ts';
import { BUDGET_FIELDS, budgetText, type BudgetCheck, type BudgetDraft, type BudgetField } from './budget.ts';

/** Tên của một mục agent: vai trò, hoặc "reviewer 2 của bước …" (F07 R5). Tên bước, vai trò là chữ của repo. */
export function agentName(t: TFunction<'f02'>, { role, reviewer }: Pick<AgentResolution, 'role' | 'reviewer'>): string {
  const r = reviewer === undefined ? null : reviewerOf(reviewer);
  return r === null ? role : t('preview.reviewer', { step: visibleName(r.step), n: r.n, role });
}

/** Các mục bị bỏ qua, kèm lý do; dùng chung cho Xem trước và lỗi tạo session. */
export function SkippedAgents({ items }: { items: readonly Pick<AgentResolution['skipped'][number], 'ref' | 'reason'>[] }) {
  const { t } = useTranslation('f02');
  return items.map((s) => (
    <span key={`${s.ref.provider}/${s.ref.model}`} className="ns-hint ns-skip">
      {t('preview.skipped', { provider: s.ref.provider, model: s.ref.model, reason: t(`skipReason.${s.reason}`) })}
    </span>
  ));
}

/** `name` vắng → tên đầy đủ (`agentName`). */
export function AgentLine({ a, name }: { a: AgentResolution; name?: string }) {
  const { t } = useTranslation('f02');
  const role = name ?? agentName(t, a);
  return (
    <li>
      {a.selected ? t('preview.agent', { role, provider: a.selected.provider, model: a.selected.model }) : t('preview.agentNone', { role })}
      {a.selected && a.unscoped && <UnscopedBadge />}
      <SkippedAgents items={a.skipped} />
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
  if (n.code === 'findings_not_used') return <>{t('notice.findingsNotUsed', { step: visibleName(n.stepId) })}</>;
  if (n.code === 'notes_not_used') return <>{t('notice.notesNotUsed', { step: visibleName(n.stepId) })}</>;
  if (n.code === 'step_without_agent') return <>{t('notice.stepWithoutAgent', { step: visibleName(n.stepId), role: n.role })}</>;
  if (n.code === 'changes_not_committed') return <>{t('notice.changesNotCommitted', { step: visibleName(n.stepId), after: visibleName(n.after) })}</>;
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
    <p className="ns-hint">
      {t('version.label', { source: t(`source.${w.source}`) })}
      {w.source === 'project' && w.configSha !== null && <code title={w.configSha}> {t('version.commit', { sha: w.configSha.slice(0, 12) })}</code>}
    </p>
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
    <fieldset className="ns-budget">
      <legend>{t('preview.budget')}</legend>
      {BUDGET_FIELDS.map((f) => {
        const cap = preview.budgetCap[f];
        const err = errors[f];
        const hintId = `${id}-${f}-hint`;
        const errId = `${id}-${f}-error`;
        return (
          <div key={f} className="ns-field ns-budget-field">
            <label htmlFor={`${id}-${f}`}>{t(`budget.${f}`)}</label>
            <CountInput
              id={`${id}-${f}`}
              value={budgetText(draft, preview.budget, f)}
              placeholder={preview.budget[f] === null ? t('budget.unlimited') : undefined}
              aria-invalid={err !== undefined}
              aria-describedby={err === undefined ? hintId : `${errId} ${hintId}`}
              onChange={(v) => onChange(f, v)}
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
    </fieldset>
  );
}

export interface PreviewPanelProps {
  preview: WorkflowPreview | undefined;
  pending: boolean;
  error: ApiError | undefined;
  budget: Omit<BudgetFormProps, 'preview'>;
  /** Ước lượng token của ảnh đính kèm; null = không có ảnh hoặc chưa có cách tính (F18 R10). */
  imageTokens: number | null;
  /** Phần "Bắt đầu từ", đứng trên base (R7b). */
  start?: ReactNode;
  /** null = không có base (không project, hoặc workflow không có worktree). */
  base: BaseFieldProps | null;
}

/** Cột phải của hộp thoại (F02 §5, T-02-15): base, budget, Xem trước; luôn mở. Base ở ngoài phần dữ liệu để vẫn sửa được khi Xem trước báo lỗi. */
export function PreviewPanel({ preview, pending, error, budget, imageTokens, base, start }: PreviewPanelProps) {
  const { t } = useTranslation('f02');
  const titleId = useId();
  const shown = base?.error === undefined && error === undefined && !pending ? preview : undefined;
  return (
    <div className="ns-col">
      {start}
      {base && <BaseField {...base} />}
      {(preview ? previewNotices(preview) : []).map((n) => (
        <p key={n} className="ns-warn" role="note">
          {t(`notice.${n}`)}
        </p>
      ))}
      {shown && <BudgetForm {...budget} preview={shown} />}
      <section className="ns-preview" aria-labelledby={titleId}>
        <h3 id={titleId}>{t('preview.summary')}</h3>
        {preview?.workflow && <VersionLine w={preview.workflow} />}
        {(preview?.notices ?? []).map((n, i) => (
          <div key={i} className="ns-warn" role="note">
            <NoticeLine n={n} />
          </div>
        ))}
        {shown ? (
          <PreviewDetails preview={shown} imageTokens={imageTokens} />
        ) : base?.error !== undefined ? null : error !== undefined ? (
          <p className="ns-error">{error.reason === 'team_rules_unreadable' ? t('error.reason.team_rules_unreadable') : t('error.load', { code: error.code })}</p>
        ) : (
          <p role="status">{t('common:status.loading')}</p>
        )}
      </section>
    </div>
  );
}

function PreviewDetails({ preview, imageTokens }: { preview: WorkflowPreview; imageTokens: number | null }) {
  const { t } = useTranslation('f02');
  const nf = useNumberFormat();
  return (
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
        {preview.agentsPending ? (
          <p role="status">{t('f04:agent.reading')}</p>
        ) : (
          <ul>
            {preview.agents.map((a) => (
              <AgentLine key={a.reviewer ?? a.role} a={a} />
            ))}
          </ul>
        )}
      </dd>
      {imageTokens !== null && (
        <>
          <dt>{t('f18:preview.images')}</dt>
          <dd>{t('f18:tokens', { tokens: nf.format(imageTokens) })}</dd>
        </>
      )}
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
  );
}
