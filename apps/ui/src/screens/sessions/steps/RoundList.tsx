// Các khối vòng thay cho dải bước khi bật "Theo vòng" (F03 R12, AC-03-10; T-03-41). Mới nhất trước, mỗi lúc mở một vòng để hội thoại bên
// dưới luôn còn chỗ. Nạp sau: chỉ cần khi người dùng bật công tắc.
import type { IterationFeedback, SessionIteration, StepView, StepViewState } from '@aidev/contracts';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { findingLocation } from '../../../components/CheckRow.tsx';
import { Severity } from '../../../components/Severity.tsx';
import { visibleCode } from '../common/visibleText.ts';
import type { DiffRange } from '../changes/useSessionDiff.ts';
import { APPROVAL_SYMBOL, STEP_STATE_LABEL, STEP_SYMBOL } from './model.ts';
import './rounds.css';

/** Số vấn đề hiện trước khi bấm "xem thêm". */
const FEEDBACK_SHOWN = 5;
const RESULTS = ['found', 'resolved', 'reopened', 'open', 'dismissed'] as const;

interface RoundStep { stepId: string; state: StepViewState; approving: boolean; loop: StepView['loop'] }

/**
 * Bước của một vòng. Vòng mới nhất của session còn chạy có thêm các bước phía sau chưa tới lượt; trạng thái ở dải bước của chúng là của vòng
 * trước, nên ở đây ghi "chưa chạy". `↺ n/max` chỉ hiện ở vòng mới nhất có bước đích.
 */
function stepsOf(rounds: readonly SessionIteration[], index: number, strip: readonly StepView[], live: boolean, approving: string | null): RoundStep[] {
  const ran = new Map(rounds[index]?.steps.map((s) => [s.stepId, s.state]));
  const last = strip.findLastIndex((s) => ran.has(s.stepId));
  const newer = new Set(rounds.slice(0, index).flatMap((r) => r.steps.map((s) => s.stepId)));
  return strip.flatMap((s, i) => {
    const state = ran.get(s.stepId) ?? (index === 0 && live && i > last && s.state !== 'skipped' ? 'not_started' : null);
    return state === null ? [] : [{ stepId: s.stepId, state, approving: index === 0 && s.stepId === approving, loop: newer.has(s.stepId) ? null : s.loop }];
  });
}

function StepMark({ s }: { s: RoundStep }) {
  const { t } = useTranslation('f03');
  return (
    <span className={`rd-step step-${s.approving ? 'approval' : s.state}`}>
      <span className="ss-symbol" aria-hidden="true">{s.approving ? APPROVAL_SYMBOL : STEP_SYMBOL[s.state]}</span>
      <span className="visually-hidden">{s.approving ? t('steps.needsApproval') : t(STEP_STATE_LABEL[s.state])}: </span>
      <span className="ss-name">{s.stepId}</span>
      {s.loop && (
        <span className="ss-meta">
          <span aria-hidden="true">↺ {s.loop.count}/{s.loop.max}</span>
          <span className="visually-hidden">{t('steps.loop', { count: s.loop.count, max: s.loop.max })}</span>
        </span>
      )}
    </span>
  );
}

/** Nút "xem thêm" biến mất sau khi bấm: đưa vị trí bàn phím tới dòng đầu tiên vừa hiện thêm (NFR-09). `more` nhận số dòng đang có. */
function useFocusAdded<T extends HTMLElement>(count: number) {
  const added = useRef<T>(null);
  const [from, setFrom] = useState<number | null>(null);
  useEffect(() => {
    if (from === null || count <= from) return;
    added.current?.focus();
    setFrom(null);
  }, [from, count]);
  return { more: () => setFrom(count), refAt: (i: number) => (i === from ? added : undefined) };
}

function Feedback({ items }: { items: readonly IterationFeedback[] }) {
  const { t } = useTranslation('f03');
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FEEDBACK_SHOWN);
  const { more, refAt } = useFocusAdded<HTMLLIElement>(shown.length);
  return (
    <>
      <p className="rd-label">{t('rounds.given', { count: items.length })}</p>
      <ul>
        {shown.map((f, i) => (
          <li key={f.id} ref={refAt(i)} tabIndex={-1}>
            <Severity level={f.severity} /> {f.file !== null && <code><bdi>{findingLocation(f)}</bdi></code>} {visibleCode(f.message)}
            {f.state !== 'open' && <span className="ss-meta"> ({t('rounds.now', { state: t(`checks.review.state.${f.state}`) })})</span>}
          </li>
        ))}
      </ul>
      {shown.length < items.length && (
        <button type="button" className="sh-btn" onClick={() => { more(); setAll(true); }}>{t('rounds.moreGiven', { count: items.length - shown.length })}</button>
      )}
    </>
  );
}

interface RoundProps {
  r: SessionIteration;
  headRef: RefObject<HTMLButtonElement | null> | undefined;
  steps: RoundStep[];
  open: boolean;
  onToggle: () => void;
  onOpenDiff: RoundListProps['onOpenDiff'];
}

function Round({ r, headRef, steps, open, onToggle, onOpenDiff }: RoundProps) {
  const { t } = useTranslation('f03');
  const bodyId = useId();
  const { commits, opened } = r;
  const why = opened ? t(opened.by === 'goto' ? 'rounds.failed' : 'rounds.asked', { step: opened.stepId }) : r.iteration === 1 ? t('rounds.first') : null;
  const results = RESULTS.filter((k) => r.findings[k] > 0).map((k) => t(`rounds.${k}`, { count: r.findings[k] }));
  // Chưa kiểm xong thì vẫn hiện số đã biết; "không có vấn đề" chỉ nói khi đã kiểm hết.
  if (!r.checked) results.push(t('rounds.unchecked'));
  return (
    <li className="rd-round">
      <button ref={headRef} type="button" className="rd-head" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={onToggle}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <strong>{t('rounds.name', { n: r.iteration })}</strong>
        {why && <span className="rd-why">{why}</span>}
        <span className="rd-steps">{steps.map((s) => <StepMark key={s.stepId} s={s} />)}</span>
        <span className="rd-result">{results.length > 0 ? results.join(' · ') : t('rounds.clean')}</span>
      </button>
      {open && (
        <div id={bodyId} className="rd-body">
          {opened?.comment && <p className="rd-comment">{t('rounds.comment', { text: visibleCode(opened.comment) })}</p>}
          {r.feedback.length > 0 && <Feedback items={r.feedback} />}
          <p className="rd-change">
            <span className="rd-label">{t('rounds.change')}</span>
            {commits ? <code>{commits.from.slice(0, 7)} → {commits.to.slice(0, 7)}</code> : <span className="ss-meta">{t('rounds.noCommit')}</span>}
            {commits && onOpenDiff && (
              <button type="button" className="sh-btn" onClick={() => onOpenDiff({ iteration: r.iteration, ...commits })}>{t('rounds.diff')}</button>
            )}
          </p>
        </div>
      )}
    </li>
  );
}

export interface RoundListProps {
  rounds: readonly SessionIteration[];
  strip: readonly StepView[];
  /** Session chưa kết thúc: vòng mới nhất còn bước chưa tới lượt. */
  live: boolean;
  /** Bước đang chờ người duyệt. */
  approving: string | null;
  /** Vắng khi session không có tab Thay đổi. */
  onOpenDiff?: ((range: DiffRange) => void) | undefined;
  /** Vắng khi đã hết vòng cũ. */
  onMore?: (() => void) | undefined;
}

export default function RoundList({ rounds, strip, live, approving, onOpenDiff, onMore }: RoundListProps) {
  const { t } = useTranslation('f03');
  // `undefined`: người dùng chưa chọn, mở vòng mới nhất kể cả khi có vòng mới. `null`: đã thu hết.
  const [picked, setPicked] = useState<number | null>();
  const { more, refAt } = useFocusAdded<HTMLButtonElement>(rounds.length);
  const current = picked === undefined ? rounds[0]?.iteration : picked;
  return (
    <div className="rd-list">
      <ol aria-label={t('rounds.label')}>
        {rounds.map((r, i) => (
          <Round
            key={r.iteration} r={r} headRef={refAt(i)} steps={stepsOf(rounds, i, strip, live, approving)} open={r.iteration === current}
            onToggle={() => setPicked(r.iteration === current ? null : r.iteration)} onOpenDiff={onOpenDiff}
          />
        ))}
      </ol>
      {onMore && <button type="button" className="sh-btn" onClick={() => { more(); onMore(); }}>{t('checks.loadMore')}</button>}
    </div>
  );
}
