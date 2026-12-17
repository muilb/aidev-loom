// Dải bước của màn session (F03 R2, T-03-16): bước theo thứ tự snapshot (gồm bước `policy` kernel chèn — nhãn
// "tự động"), ký hiệu trạng thái + tên trạng thái cho trình đọc màn hình, số lần thử, thời lượng, `↺ n/max`.
// Bấm bước → chọn step run mới nhất của bước đó để lọc các tab (Hội thoại; Kiểm tra khi có T-03-19).
// Nhãn + xác suất của bước `decide` (R11) thuộc T-03-17. Chat không workspace không có dải bước (R10): `SessionView`
// chỉ dựng dải này cho session workflow.
import type { Id, StepView } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { formatElapsed } from '../common/useNow.ts';
import { STEP_STATE_LABEL, STEP_SYMBOL } from './model.ts';
import { useSessionSteps } from './useSessionSteps.ts';
import './steps.css';

/** Bước đang chọn để lọc tab: step run mới nhất của bước tại lúc bấm. */
export interface StepFilter {
  stepId: string;
  stepRunId: Id;
}

export interface StepStripProps {
  sessionId: Id;
  /** `null` = không lọc. */
  selected: StepFilter | null;
  onSelect(filter: StepFilter | null): void;
}

export function StepStrip({ sessionId, selected, onSelect }: StepStripProps) {
  const { t } = useTranslation('f03');
  const q = useSessionSteps(sessionId);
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
    <nav className="ss" aria-label={t('steps.label')}>
      <ol className="ss-list">
        {q.data.map((s) => (
          <li key={s.stepId}>
            <StepButton step={s} pressed={s.stepId === selected?.stepId} onSelect={onSelect} />
          </li>
        ))}
      </ol>
    </nav>
  );
}

function StepButton({ step: s, pressed, onSelect }: { step: StepView; pressed: boolean; onSelect(f: StepFilter | null): void }) {
  const { t } = useTranslation('f03');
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
      {s.attempts > 1 && <span className="ss-meta">{t('steps.attempts', { count: s.attempts })}</span>}
      {s.durationMs !== null && <span className="ss-meta">{formatElapsed(s.durationMs)}</span>}
      {s.loop && (
        <span className="ss-meta" aria-label={t('steps.loop', { count: s.loop.count, max: s.loop.max })}>
          ↺ {s.loop.count}/{s.loop.max}
        </span>
      )}
    </button>
  );
}
