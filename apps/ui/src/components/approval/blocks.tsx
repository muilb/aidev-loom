// Phần chỉ hiển thị của thẻ duyệt (F09 §5): tóm tắt plan / diff / checks theo `show`, dòng Jev (R10), dòng base (R13),
// bảng vi phạm policy (F08 R10), dòng lý do (R15). Không phần nào ở đây đổi được quyết định (INV-15).
import type { BaseStatus, PolicyViolation } from '@aidev/contracts';
import { HEURISTIC_POLICY_RULES } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { whileOpen } from '../../engine/while-open.ts';
import { FindingsBox } from './FindingsBox.tsx';
import { baseConflicts, checkLines, diffTotals, scopeVerdict, type ApprovalConcern, type CardTarget, type ReviewPayload } from './model.ts';
import type { ConcernsState } from './useConcerns.ts';
import { useStepResults } from './useStepResults.ts';

export type { CardTarget } from './model.ts';
export type OpenTarget = (target: CardTarget) => void;

function LoadError({ error }: { error: unknown }) {
  const { t } = useTranslation('f09');
  return <span role="alert">{t('card.loadFailed', { code: toApiError(error).code })}</span>;
}

/** Khoá query có `approvalId`: approval vòng sau cùng session phải hỏi lại engine, không dùng số liệu vòng trước. */
function DiffSummary({ sessionId, approvalId }: { sessionId: string; approvalId: string }) {
  const { t } = useTranslation('f09');
  const engine = useEngine();
  const q = useQuery({ queryKey: ['session.diff', { sessionId }, approvalId], ...whileOpen(() => engine.call('session.diff', { sessionId })) });
  if (q.isError) return <LoadError error={q.error} />;
  if (!q.data || !('files' in q.data)) return null;
  const s = diffTotals(q.data.files, q.data.moreFiles);
  return <span>{t('card.diff', { files: s.files, added: s.added, deleted: s.deleted })}</span>;
}

const shortSha = (sha: string) => sha.slice(0, 7);

/** R16: check của từng bước; kết quả ở commit khác `headSha` không có ✓ và ghi rõ hai commit. */
function ChecksSummary({ sessionId, approvalId, headSha }: { sessionId: string; approvalId: string; headSha: string | null }) {
  const { t } = useTranslation('f09');
  const { results, error } = useStepResults(sessionId, approvalId);
  if (error !== null) return <LoadError error={error} />;
  if (!results) return null;
  const lines = checkLines(results, headSha);
  if (lines.length === 0) return <span>{t('card.checksNone')}</span>;
  const stale = new Map(lines.flatMap((l) => (l.staleSha === null ? [] : [[l.stepId, l.staleSha] as const])));
  return (
    <span>
      {t('card.checks')}{' '}
      {lines.map((l) => {
        const state = !l.passed ? 'checkFailed' : l.staleSha !== null ? 'checkStale' : 'checkPassed';
        return (
          <span key={`${l.stepId}:${l.name}`} className={`ap-check ${state === 'checkPassed' ? 'ap-pass' : 'ap-fail'}`}>
            {l.name} <span aria-hidden="true">{{ checkPassed: '✓', checkFailed: '✕', checkStale: '⚠' }[state]}</span>
            <span className="visually-hidden">{t(`card.${state}`)}</span>
          </span>
        );
      })}
      {headSha !== null &&
        [...stale].map(([stepId, sha]) => (
          <span key={stepId} className="ap-stale">
            {t('card.staleCommit', { step: stepId, checked: shortSha(sha), head: shortSha(headSha) })}
          </span>
        ))}
    </span>
  );
}

function useConcernText(): (c: ApprovalConcern) => string {
  const { t } = useTranslation('f09');
  return (c) => ('count' in c ? t(`concern.${c.kind}`, { count: c.count }) : t(`concern.${c.kind}`, { name: c.name }));
}

/** R15: dòng lý do cạnh các nút; bấm một lý do → mở chỗ xem nó. Không có vấn đề hoặc đang tải → không vẽ. */
export function ConcernLine({ state, onOpen, id }: { state: ConcernsState; onOpen?: OpenTarget | undefined; id?: string | undefined }) {
  const { t } = useTranslation('f09');
  const text = useConcernText();
  if (state.error !== null) return <p id={id} className="ap-line ap-concerns">{t('concern.unknown', { code: toApiError(state.error).code })}</p>;
  if (state.concerns === undefined || state.concerns.length === 0) return null;
  return (
    <p id={id} className="ap-line ap-concerns">
      <span aria-hidden="true">⚠ </span>
      <span className="visually-hidden">{t('concern.label')} </span>
      {state.concerns.map((c, i) => (
        <span key={'count' in c ? c.kind : `${c.kind}:${c.stepId}:${c.name}`}>
          {i > 0 && ' · '}
          {onOpen ? (
            <button type="button" className="ap-link" onClick={() => onOpen(c.target)}>
              {text(c)}
            </button>
          ) : (
            text(c)
          )}
        </span>
      ))}
    </p>
  );
}

export interface ReviewBlocksProps {
  sessionId: string;
  approvalId: string;
  payload: ReviewPayload;
  onOpen?: OpenTarget | undefined;
  /**
   * Hộp Bỏ qua / Mở lại finding dưới khối checks (R12). Thẻ đã quyết định (R8) không có: danh sách là trạng thái hiện
   * tại của session, không phải lúc quyết định.
   */
  findings?: boolean | undefined;
}

/**
 * Dòng tóm tắt + nút xem chi tiết, theo đúng thứ tự `show` của bước (plan, diff, checks). `headSha` null = chưa có
 * workspace → không có diff để xem (`session.diff` trả `not_found`), bỏ khối diff.
 */
export function ReviewBlocks({ sessionId, approvalId, payload, onOpen, findings }: ReviewBlocksProps) {
  const { t } = useTranslation('f09');
  const has = (b: 'plan' | 'diff' | 'checks') => payload.show.includes(b) && (b !== 'diff' || payload.headSha !== null);
  return (
    <>
      {(has('diff') || has('checks')) && (
        <p className="ap-line ap-summary">
          {has('diff') && <DiffSummary sessionId={sessionId} approvalId={approvalId} />}
          {has('diff') && has('checks') && <span aria-hidden="true"> · </span>}
          {has('checks') && <ChecksSummary sessionId={sessionId} approvalId={approvalId} headSha={payload.headSha} />}
        </p>
      )}
      {findings === true && has('checks') && <FindingsBox sessionId={sessionId} cardId={approvalId} />}
      {payload.scopeDrift && <JevLine p={payload.scopeDrift.probability} />}
      {payload.scopeDiffLateMs !== undefined && (
        <p className="ap-line ap-jev">
          {t('card.jev')} {t('card.jevLate', { seconds: payload.scopeDiffLateMs / 1000 })}
        </p>
      )}
      {payload.baseStatus && <BaseLine base={payload.baseStatus} />}
      {onOpen && (has('plan') || has('diff') || has('checks')) && (
        <p className="ap-actions">
          {has('plan') && (
            <button type="button" className="sh-btn" onClick={() => onOpen({ kind: 'plan' })}>
              {t('card.viewPlan')}
            </button>
          )}
          {has('diff') && (
            <button type="button" className="sh-btn" onClick={() => onOpen({ kind: 'diff' })}>
              {t('card.viewDiff')}
            </button>
          )}
          {has('checks') && (
            <button type="button" className="sh-btn" onClick={() => onOpen({ kind: 'checks' })}>
              {t('card.viewChecks')}
            </button>
          )}
        </p>
      )}
    </>
  );
}

/** R10: một dòng gợi ý, không chặn, không chọn sẵn; `0.3 < p < 0.7` không hiện. */
export function JevLine({ p }: { p: number }) {
  const { t } = useTranslation('f09');
  const v = scopeVerdict(p);
  if (v === null) return null;
  const text = t(v === 'drift' ? 'card.jevDrift' : 'card.jevInScope', { p: p.toFixed(2) });
  return (
    <p className={`ap-line ap-jev ap-jev-${v}`}>
      {t('card.jev')}{' '}
      {v === 'drift' && <span aria-hidden="true">⚠ </span>}
      {text}
    </p>
  );
}

/** R13: "Base đã tiến N commit · xung đột: a.ts, b.ts … và K file khác". */
export function BaseLine({ base }: { base: BaseStatus }) {
  const { t } = useTranslation('f09');
  const { shown, more } = baseConflicts(base);
  const files = [...shown, ...(more > 0 ? [t('card.moreFiles', { count: more })] : [])].join(', ');
  return (
    <p className="ap-line ap-base">
      {t('card.base', { count: base.aheadBy })}
      {shown.length > 0 && ` · ${t('card.conflicts', { files })}`}
    </p>
  );
}

/** F08 R10: mỗi vi phạm một dòng; dòng có file mở diff của file đó; quy tắc heuristic gắn nhãn "có thể sai" (02 §8.2). */
export function PolicyTable({ violations, onOpen }: { violations: readonly PolicyViolation[]; onOpen?: OpenTarget | undefined }) {
  const { t } = useTranslation('f09');
  return (
    <table className="ap-policy">
      <caption>{t('policy.caption')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('policy.rule')}</th>
          <th scope="col">{t('policy.file')}</th>
          <th scope="col">{t('policy.detail')}</th>
        </tr>
      </thead>
      <tbody>
        {violations.map((v, i) => (
          <tr key={`${v.rule}:${v.file ?? ''}:${i}`}>
            <td>
              <code>{v.rule}</code>
              {(v.heuristic || HEURISTIC_POLICY_RULES.includes(v.rule)) && <span className="ap-heuristic"> ({t('policy.heuristic')})</span>}
            </td>
            <td>
              {v.file === null ? (
                '—'
              ) : onOpen ? (
                <button type="button" className="ap-link" aria-label={t('policy.openDiff', { file: v.file })} onClick={() => onOpen({ kind: 'diff', file: v.file ?? undefined })}>
                  {v.file}
                </button>
              ) : (
                <code>{v.file}</code>
              )}
            </td>
            <td>{v.detail}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
