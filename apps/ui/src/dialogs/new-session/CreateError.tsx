// Lỗi `session.create` cạnh nút Bắt đầu. Lỗi tham số đã khai báo hiện tại trường (`ParamsForm`); ở đây còn key lạ /
// `params` sai kiểu, budget vượt trần đang đặt (`budget.<trường>`: `over_cap`, T-12-25) và lỗi không gắn trường nào của
// hộp thoại (hiện mã lỗi, để không lần từ chối nào im lặng).
import { WORKFLOW_CHANGED, type ApiError, type SessionCreateBlockReason, type WorkflowPreview } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { isAttachmentError } from '../../components/attachments/index.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { tKey } from '../../i18n/keys.ts';
import { visibleName } from '../../screens/sessions/common/visibleText.ts';
import { prCreateError } from './from-pr/error.ts';
import { isChecksMissing, reviewerOf, serverBlock } from './model.ts';
import { SkippedAgents } from './PreviewPanel.tsx';

/** Lý do chặn chỉ biết khi tạo (tiền kiểm workspace, file ràng buộc); lý do khác dùng câu của nút Bắt đầu. */
const REASON_TEXT: Partial<Record<SessionCreateBlockReason, string>> = {
  base_unavailable: tKey('f02:error.reason.base_unavailable'),
  namespace_missing: tKey('f02:error.reason.namespace_missing'),
  namespace_taken: tKey('f02:error.reason.namespace_taken'),
  lfs_missing: tKey('f02:error.reason.lfs_missing'),
  constraints_invalid: tKey('f02:error.reason.constraints_invalid'),
  team_rules_unreadable: tKey('f02:error.reason.team_rules_unreadable'),
};

const BUDGET_LABEL = { tokens: tKey('f02:budget.tokens'), turns: tKey('f02:budget.turnsLabel'), minutes: tKey('f02:budget.minutes') } as const;

/** Không chọn được agent lúc tạo (02 §7.2, AC-07-11): từng vai trò, hoặc từng reviewer của bước `review`, kèm lý do bỏ qua. */
function AgentErrors({ errors }: { errors: NonNullable<ApiError['agentErrors']> }) {
  const { t } = useTranslation('f02');
  return (
    <div className="ns-error ns-blocked" role="alert">
      {t('error.agents')}
      <ul className="ns-agent-errors">
        {Object.entries(errors).map(([key, skipped]) => {
          const r = reviewerOf(key);
          return (
            <li key={key}>
              {r ? t('error.reviewer', { step: visibleName(r.step), n: r.n }) : t('error.role', { role: visibleName(key) })}
              <SkippedAgents items={skipped} />
            </li>
          );
        })}
      </ul>
      {t('error.agentsFix')}{' '}
      {/* Thiếu cả vai trò khác thì đổi sang workflow không review cũng chưa chắc chạy được. */}
      {Object.keys(errors).every((key) => reviewerOf(key)) && t('error.withoutReview')}
    </div>
  );
}

export interface CreateErrorProps {
  error: ApiError;
  /** Tham số workflow khai báo. */
  declared: ReadonlySet<string>;
  /** Trần đang đặt, theo Xem trước. */
  budgetCap: WorkflowPreview['budgetCap'] | undefined;
}

/** Câu của lý do chặn; hai lý do có thêm câu riêng theo `details`. */
function reasonText(error: ApiError) {
  if (isChecksMissing(error)) return tKey('f02:error.checksMissing');
  const { reason, details } = error;
  if (details?.['remote'] === true) return tKey('f02:error.reason.namespace_taken_remote');
  if (details?.['brokenWorktree'] === undefined) return REASON_TEXT[reason as SessionCreateBlockReason] ?? prCreateError(reason);
  return details['brokenRecent'] === true ? tKey('f02:error.reason.worktree_recent') : tKey('f02:error.reason.worktree_broken');
}

export function CreateError({ error, declared, budgetCap }: CreateErrorProps) {
  const { t, i18n } = useTranslation('f02');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const fields = error.fieldErrors ?? {};
  const lines: string[] = [];
  let atField = false;
  for (const [key, code] of Object.entries(fields)) {
    if (!key.startsWith('params')) continue;
    const name = key.replace(/^params\.?/, '');
    if (declared.has(name)) atField = true;
    else lines.push(t('field.param', { name, error: t(`field.${code}`, { defaultValue: t('field.invalid') }) }));
  }
  for (const f of ['tokens', 'turns', 'minutes'] as const) {
    const cap = budgetCap?.[f];
    if (fields[`budget.${f}`] === 'over_cap' && typeof cap === 'number') lines.push(t('budget.serverOver', { field: t(BUDGET_LABEL[f]), cap: nf.format(cap) }));
  }
  const block = serverBlock(error);
  const reasonKey = reasonText(error);
  // AC-05-18: bản ở base khác bản đã xem; Xem trước đọc lại bản mới (hooks.ts).
  const changed = error.code === 'conflict' && error.reason === WORKFLOW_CHANGED ? t('error.workflowChanged') : undefined;
  const names = { branch: String(error.details?.['branch'] ?? 'aidev/…'), dir: visibleName(String(error.details?.['brokenWorktree'])) };
  const general = isAttachmentError(error) ? t('f18:createFailed') : block ? t(`blocked.${block}`) : (changed ?? (reasonKey ? t(reasonKey, names) : t('error.create', { code: error.code })));
  if (error.agentErrors && Object.keys(error.agentErrors).length > 0) return <AgentErrors errors={error.agentErrors} />;
  if (lines.length === 0 && atField) return null;
  return (
    <p className="ns-error ns-blocked" role="alert">
      {lines.length > 0 ? lines.join(' ') : general}
    </p>
  );
}
