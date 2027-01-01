// Dải bước của màn session (F03 R2, T-03-16): bước theo thứ tự snapshot (gồm bước `policy` kernel chèn — nhãn
// "tự động"), bước bỏ qua gom cuối sau nhãn "bỏ qua:"; step type và "tự động" chỉ ở `title` và chữ cho trình đọc màn hình; ký hiệu trạng thái + tên trạng thái cho trình đọc màn hình, số lần thử, thời lượng, `↺ n/max`.
// Bấm bước → chọn step run mới nhất của bước đó để lọc các tab (Hội thoại; Kiểm tra khi có T-03-19); bước đang chọn
// chạy lần thử mới (ví dụ `on_fail.goto`) thì bộ lọc chuyển theo step run mới.
// Bước `decide` (R11, T-03-17): nhãn + xác suất đã ghi ngay trên bước; chọn bước đó thì thẻ quyết định mở dưới dải.
// Công tắc "Theo vòng" (R12): chỉ hiện khi session có từ hai vòng; bật thì các khối vòng thay dải bước và bỏ bộ lọc theo bước.
// Chat không workspace không có dải bước (R10): `SessionView` chỉ dựng dải này cho session workflow.
import type { Id, QueueReason, SessionDetail, StepView } from '@aidev/contracts';
import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { queueReasonText, useClockText } from '../common/status.ts';
import { formatElapsed } from '../common/useNow.ts';
import { ulidTime } from '../live/model.ts';
import { ElapsedSince } from '../live/parts.tsx';
import { visibleName } from '../common/visibleText.ts';
import { StepDecisions } from '../decisions/DecisionPanels.tsx';
import { shortProbability } from '../decisions/model.ts';
import { APPROVAL_SYMBOL, STEP_STATE_LABEL, STEP_SYMBOL } from './model.ts';
import type { DiffRange } from '../changes/useSessionDiff.ts';
import { useSessionIterations } from './useSessionIterations.ts';
import type { useSessionSteps } from './useSessionSteps.ts';
import './steps.css';

const RoundList = lazy(() => import('./RoundList.tsx'));

/** Bước đang chọn để lọc tab: step run mới nhất của bước (cập nhật khi bước chạy lần thử mới). */
export interface StepFilter {
  stepId: string;
  stepRunId: Id;
}

export interface StepStripProps {
  sessionId: Id;
  /** `session.steps`, đọc ở `SessionView` (dùng chung với dòng "đang làm gì", R4b). */
  stepsQuery: ReturnType<typeof useSessionSteps>;
  /** Bước hiện tại và lý do chờ của session: chờ lượt agent → nhãn "Chờ lượt <provider>" trên bước đó (AC-12-24); chờ duyệt → "chờ bạn duyệt". */
  waiting?: Pick<SessionDetail, 'state' | 'currentStepId' | 'queueReason' | 'waitingFor'>;
  /** `null` = không lọc. */
  selected: StepFilter | null;
  onSelect(filter: StepFilter | null): void;
  /** Mở tab Thay đổi ở đúng commit của một vòng; vắng khi session không có tab đó. */
  onOpenDiff?: ((range: DiffRange) => void) | undefined;
}

/** Lý do chờ lượt của bước `stepId`; engine chỉ điền cho session `running` khi chờ hàng provider hoặc chờ hết 429 (02 §11). */
function queueReasonOf(w: StepStripProps['waiting'], stepId: string): QueueReason | null {
  return w?.state === 'running' && w.currentStepId === stepId ? w.queueReason : null;
}

const waitsForApproval = (w: StepStripProps['waiting'], stepId: string): boolean =>
  w?.state === 'waiting' && w.waitingFor === 'approval' && w.currentStepId === stepId;

export function StepStrip({ sessionId, stepsQuery, waiting, selected, onSelect, onOpenDiff }: StepStripProps) {
  const { t } = useTranslation('f03');
  const cardId = useId();
  const { data: steps, error } = stepsQuery;
  const rounds = useSessionIterations(sessionId, steps?.some((s) => s.attempts > 1) ?? false);
  const [byRound, setByRound] = useState(false);
  const latest = selected === null ? undefined : steps?.find((s) => s.stepId === selected.stepId)?.lastStepRunId;
  useEffect(() => {
    if (selected !== null && latest != null && latest !== selected.stepRunId) onSelect({ stepId: selected.stepId, stepRunId: latest });
  }, [selected, latest, onSelect]);
  if (error) {
    // Engine chưa có `session.steps` (trước T-03-09) → không hiện dải bước thay vì báo lỗi.
    const err = toApiError(error);
    return err.code === 'unsupported' ? null : (
      <p className="ss-error" role="alert">
        {t('steps.loadFailed', { code: err.code })}
      </p>
    );
  }
  if (!steps || steps.length === 0) return null;
  const skipped = steps.filter((s) => s.state === 'skipped');
  const planned = steps.filter((s) => s.state !== 'skipped');
  const item = (s: StepView) => (
    <li key={s.stepId}>
      {/* Nhãn đi cùng bước bỏ qua đầu tiên, để khi xuống dòng không bị rớt lại dòng trên. */}
      {s === skipped[0] && <span className="ss-meta">{t('steps.skippedGroup')} </span>}
      <StepButton
        step={s} queueReason={queueReasonOf(waiting, s.stepId)} approving={waitsForApproval(waiting, s.stepId)}
        selected={s.stepId === selected?.stepId} cardId={cardId} onSelect={onSelect}
      />
      {planned.includes(s) && s !== planned.at(-1) && <span className="ss-arrow" aria-hidden="true">→</span>}
    </li>
  );
  const hasRounds = (rounds.data?.[0]?.iteration ?? 1) > 1;
  const list = (
    <ol className="ss-list">
      {planned.map(item)}
      {skipped.map(item)}
    </ol>
  );
  const decide = selected !== null && steps.some((s) => s.stepId === selected.stepId && s.uses === 'decide') ? selected : null;
  return (
    <>
      <nav className="ss-bar" aria-label={t('steps.label')}>
        <p className="ss-head-line">
          <span className="ss-title">{t('steps.title')}</span>
          <span>{t('steps.progress', { done: planned.filter((s) => s.state === 'passed').length, total: planned.length })}</span>
          {hasRounds && <RoundSwitch on={byRound} onChange={(on) => { setByRound(on); if (on) onSelect(null); }} />}
        </p>
        {rounds.data && hasRounds && byRound ? (
          <Suspense fallback={list}>
            <RoundList
              rounds={rounds.data} strip={steps} live={waiting?.state === 'running' || waiting?.state === 'waiting'} onOpenDiff={onOpenDiff}
              approving={steps.find((s) => waitsForApproval(waiting, s.stepId))?.stepId ?? null} onMore={rounds.hasNextPage ? () => void rounds.fetchNextPage() : undefined}
            />
          </Suspense>
        ) : list}
      </nav>
      {decide && <StepDecisions key={decide.stepId} id={cardId} sessionId={sessionId} stepId={decide.stepId} stepRunId={decide.stepRunId} />}
    </>
  );
}

function RoundSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation('f03');
  return (
    <label className="ss-switch">
      <input type="checkbox" role="switch" checked={on} aria-checked={on} onChange={(e) => onChange(e.target.checked)} /> {t('rounds.switch')}
    </label>
  );
}

interface StepButtonProps {
  step: StepView;
  /** Lý do bước đang chờ lượt; null = không chờ. */
  queueReason: QueueReason | null;
  /** Session đang chờ người duyệt ở bước này. */
  approving: boolean;
  selected: boolean;
  /** Id vùng thẻ quyết định của bước `decide` đang chọn. */
  cardId: string;
  onSelect(f: StepFilter | null): void;
}

function StepButton({ step: s, queueReason, approving, selected, cardId, onSelect }: StepButtonProps) {
  const { t } = useTranslation('f03');
  const time = useClockText();
  const runId = s.lastStepRunId;
  const decide = s.uses === 'decide';
  const hint = decide ? t(selected ? 'decision.close' : 'decision.open', { step: s.stepId }) : t(selected ? 'steps.unfilter' : 'steps.filter', { step: s.stepId });
  const failed = s.state === 'failed';
  const state = approving ? t('steps.needsApproval') : failed ? t(s.cutOff ? 'steps.noResult' : 'steps.failed') : t(STEP_STATE_LABEL[s.state]);
  const running = s.state === 'running' && !approving;
  const why = [s.cutOff && t(`checks.review.cutOff.${s.cutOff}`), s.rerun && t('checks.review.rerun')].filter(Boolean).join('\n');
  const type = s.auto ? `${s.uses} · ${t('steps.auto')}` : s.uses;
  return (
    <button
      type="button"
      className={`ss-step step-${approving ? 'approval' : s.state}`}
      data-step={s.stepId}
      aria-pressed={selected}
      disabled={runId === null}
      aria-expanded={decide ? selected : undefined}
      aria-controls={decide && selected ? cardId : undefined}
      title={runId === null ? type : [type, why, hint].filter(Boolean).join('\n')}
      onClick={() => onSelect(selected || runId === null ? null : { stepId: s.stepId, stepRunId: runId })}
    >
      <span className="ss-symbol" aria-hidden="true">
        {approving ? APPROVAL_SYMBOL : STEP_SYMBOL[s.state]}
      </span>
      <span className="visually-hidden">{state}: </span>
      <span className="ss-name">{s.stepId}</span>
      <span className="visually-hidden"> {type}</span>
      {s.decision && (
        <span className="ss-decision">
          <span aria-hidden="true">→ </span>
          <span className="visually-hidden">{t('f12:jev.points.recent.label')}: </span>
          <bdi>{visibleName(s.decision.label)}</bdi>
          {s.decision.probability !== null && ` ${shortProbability(s.decision.probability)}`}
        </span>
      )}
      {queueReason && <span className="ss-wait">{queueReasonText(t, queueReason, time)}</span>}
      {s.rerun && <span className="ss-meta">{t('steps.rerun')}</span>}
      {s.attempts > 1 && <span className="ss-meta">{t('steps.attempts', { count: s.attempts })}</span>}
      {(approving || running || failed) && <span className="ss-now" aria-hidden="true">{state}</span>}
      {running && runId !== null && !queueReason && <span className="ss-meta" data-volatile=""><ElapsedSince since={ulidTime(runId)} /></span>}
      {s.durationMs !== null && <span className="ss-meta">{formatElapsed(s.durationMs)}</span>}
      {s.loop && (
        <span className="ss-meta">
          <span aria-hidden="true">
            ↺ {s.loop.count}/{s.loop.max}
          </span>
          <span className="visually-hidden">{t('steps.loop', { count: s.loop.count, max: s.loop.max })}</span>
        </span>
      )}
    </button>
  );
}
