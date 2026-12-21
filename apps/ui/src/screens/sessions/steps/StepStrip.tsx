// Dải bước của màn session (F03 R2, T-03-16): bước theo thứ tự snapshot (gồm bước `policy` kernel chèn — nhãn
// "tự động"), ký hiệu trạng thái + tên trạng thái cho trình đọc màn hình, số lần thử, thời lượng, `↺ n/max`.
// Bấm bước → chọn step run mới nhất của bước đó để lọc các tab (Hội thoại; Kiểm tra khi có T-03-19); bước đang chọn
// chạy lần thử mới (ví dụ `on_fail.goto`) thì bộ lọc chuyển theo step run mới.
// Nhãn + xác suất của bước `decide` (R11) thuộc T-03-17. Chat không workspace không có dải bước (R10): `SessionView`
// chỉ dựng dải này cho session workflow.
import type { Id, QueueReason, SessionDetail, StepView } from '@aidev/contracts';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { queueReasonText, useClockText } from '../common/status.ts';
import { formatElapsed } from '../common/useNow.ts';
import { STEP_STATE_LABEL, STEP_SYMBOL } from './model.ts';
import { useSessionSteps } from './useSessionSteps.ts';
import './steps.css';

/** Bước đang chọn để lọc tab: step run mới nhất của bước (cập nhật khi bước chạy lần thử mới). */
export interface StepFilter {
  stepId: string;
  stepRunId: Id;
}

export interface StepStripProps {
  sessionId: Id;
  /** Bước đang chạy và lý do chờ của session: chờ lượt agent → nhãn "Chờ lượt <provider>" trên bước đó (AC-12-24). */
  waiting?: Pick<SessionDetail, 'state' | 'currentStepId' | 'queueReason'>;
  /** `null` = không lọc. */
  selected: StepFilter | null;
  onSelect(filter: StepFilter | null): void;
}

/** Lý do chờ lượt của bước `stepId`; engine chỉ điền cho session `running` khi chờ hàng provider hoặc chờ hết 429 (02 §11). */
function waitOf(w: StepStripProps['waiting'], stepId: string): QueueReason | null {
  return w?.state === 'running' && w.currentStepId === stepId ? w.queueReason : null;
}

export function StepStrip({ sessionId, waiting, selected, onSelect }: StepStripProps) {
  const { t } = useTranslation('f03');
  const q = useSessionSteps(sessionId);
  const latest = selected === null ? undefined : q.data?.find((s) => s.stepId === selected.stepId)?.lastStepRunId;
  useEffect(() => {
    if (selected !== null && latest != null && latest !== selected.stepRunId) onSelect({ stepId: selected.stepId, stepRunId: latest });
  }, [selected, latest, onSelect]);
  if (q.error) {
    // Engine chưa có `session.steps` (trước T-03-09) → không hiện dải bước thay vì báo lỗi.
    const err = toApiError(q.error);
    return err.code === 'unsupported' ? null : (
      <p className="ss-error" role="alert">
        {t('steps.loadFailed', { code: err.code })}
      </p>
    );
  }
  if (!q.data || q.data.length === 0) return null;
  return (
    <nav className="ss-bar" aria-label={t('steps.label')}>
      <ol className="ss-list">
        {q.data.map((s) => (
          <li key={s.stepId}>
            <StepButton step={s} wait={waitOf(waiting, s.stepId)} pressed={s.stepId === selected?.stepId} onSelect={onSelect} />
          </li>
        ))}
      </ol>
    </nav>
  );
}

function StepButton({ step: s, wait, pressed, onSelect }: { step: StepView; wait: QueueReason | null; pressed: boolean; onSelect(f: StepFilter | null): void }) {
  const { t } = useTranslation('f03');
  const time = useClockText();
  const runId = s.lastStepRunId;
  return (
    <button
      type="button"
      className={`ss-step step-${s.state}`}
      data-step={s.stepId}
      aria-pressed={pressed}
      disabled={runId === null}
      title={runId === null ? undefined : t(pressed ? 'steps.unfilter' : 'steps.filter', { step: s.stepId })}
      onClick={() => onSelect(pressed || runId === null ? null : { stepId: s.stepId, stepRunId: runId })}
    >
      <span className="ss-symbol" aria-hidden="true">
        {STEP_SYMBOL[s.state]}
      </span>
      <span className="visually-hidden">{t(STEP_STATE_LABEL[s.state])}: </span>
      <span className="ss-name">{s.stepId}</span>
      <span className="ss-uses">{s.uses}</span>
      {s.auto && <span className="ss-tag">{t('steps.auto')}</span>}
      {wait && <span className="ss-wait">{queueReasonText(t, wait, time)}</span>}
      {s.attempts > 1 && <span className="ss-meta">{t('steps.attempts', { count: s.attempts })}</span>}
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
