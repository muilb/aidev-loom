// Thẻ duyệt dùng chung (F09 §5, T-09-08) cho màn session (F03) và màn Cần bạn: khối tóm tắt theo `show`, dòng Jev,
// dòng base, bảng vi phạm policy, ô nhận xét và các nút quyết định. Phím A / C / R chỉ chạy khi focus nằm trong thẻ
// (không tính lúc đang gõ trong ô nhận xét, AC-09-07). Jev và base chỉ hiển thị, không đổi trạng thái (INV-15).
// `decided` → hiện lại read-only ở tab Sự kiện (R8).
import { COMMENT_MAX_CHARS, MIN_REASON_CHARS, type ApprovalDecision } from '@aidev/contracts';
import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PolicyTable, ReviewBlocks, type OpenTarget } from './blocks.tsx';
import { cardDecisions, commentError, decisionForKey, DECISION_KEYS, type CardPayload, type CommentError } from './model.ts';
import { useDecide } from './useDecide.ts';
import './approval.css';

export interface ApprovalCardInfo {
  id: string;
  sessionId: string;
  title: string;
  /** Mốc tạo approval (ms, `TimestampSchema`). */
  createdAt: number;
}

export interface ApprovalCardProps {
  approval: ApprovalCardInfo;
  payload: CardPayload;
  /** Quyết định đã có (R8): thẻ chỉ đọc, không nút. */
  decided?: { decision: ApprovalDecision; comment: string | null } | undefined;
  onOpen?: OpenTarget | undefined;
  onDecided?: ((decision: ApprovalDecision) => void) | undefined;
  /** Mốc "bây giờ" (ms) để tính số phút chờ; mặc định `Date.now()`. */
  now?: number | undefined;
}

function waitingMinutes(createdAt: number, now: number): number {
  return Math.max(0, Math.floor((now - createdAt) / 60_000));
}

function DecidedFooter({ decided }: { decided: NonNullable<ApprovalCardProps['decided']> }) {
  const { t } = useTranslation('f09');
  return (
    <p className="ap-decided">
      <strong>{t(`decided.${decided.decision}`)}</strong>
      {decided.comment !== null && decided.comment !== '' && <span> · {t('decided.comment', { comment: decided.comment })}</span>}
    </p>
  );
}

/** Trạng thái form quyết định; giữ ở thẻ để phím A / C / R chạy cả khi focus ở chính thẻ (không chỉ trong form). */
function useDecideForm(approvalId: string, payload: CardPayload, onDecided: ApprovalCardProps['onDecided']) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState<CommentError | null>(null);
  const { state, decide } = useDecide(approvalId, onDecided);
  const allowed = cardDecisions(payload);
  const locked = state.status === 'sending' || state.status === 'done' || state.status === 'conflict';
  const submit = (decision: ApprovalDecision) => {
    if (locked) return;
    const e = commentError(decision, comment);
    setError(e);
    if (e === null) decide(decision, comment);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const d = decisionForKey(e.key, allowed);
    if (d === null) return;
    e.preventDefault();
    submit(d);
  };
  return { comment, setComment, error, state, allowed, locked, submit, onKeyDown };
}

type DecideFormState = ReturnType<typeof useDecideForm>;

function DecideForm({ form, policy }: { form: DecideFormState; policy: boolean }) {
  const { t } = useTranslation('f09');
  const commentId = useId();
  const errorId = useId();
  const { error, state, locked } = form;
  const label = (d: ApprovalDecision) => {
    const key = DECISION_KEYS[d];
    return key === undefined ? t(`decide.${d}`) : t('decide.withKey', { label: t(`decide.${d}`), key: key.toUpperCase() });
  };

  return (
    <div className="ap-form">
      <label htmlFor={commentId}>{policy ? t('decide.reason', { min: MIN_REASON_CHARS }) : t('decide.comment')}</label>
      <textarea
        id={commentId}
        value={form.comment}
        rows={2}
        maxLength={COMMENT_MAX_CHARS}
        disabled={locked}
        aria-invalid={error !== null}
        aria-describedby={error !== null ? errorId : undefined}
        onChange={(e) => form.setComment(e.target.value)}
      />
      {error !== null && (
        <p id={errorId} role="alert" className="ap-error">
          {t(`decide.${error}`, { min: MIN_REASON_CHARS })}
        </p>
      )}
      <p className="ap-buttons">
        {form.allowed.map((d) => (
          <button key={d} type="button" disabled={locked} aria-keyshortcuts={DECISION_KEYS[d]?.toUpperCase()} onClick={() => form.submit(d)}>
            {label(d)}
          </button>
        ))}
      </p>
      {state.status === 'conflict' && <p role="status">{t('decide.conflict')}</p>}
      {state.status === 'failed' && (
        <p role="alert" className="ap-error">
          {t('decide.failed', { code: state.error.code })}
        </p>
      )}
    </div>
  );
}

/**
 * Thẻ duyệt. Thân thẻ có `key={approval.id}`: đổi sang approval khác trên cùng chỗ đặt (màn Cần bạn, tab Sự kiện)
 * thì nhận xét, lỗi và trạng thái gửi của approval cũ không mang sang.
 */
export function ApprovalCard(props: ApprovalCardProps) {
  return <ApprovalCardBody key={props.approval.id} {...props} />;
}

function ApprovalCardBody({ approval, payload, decided, onOpen, onDecided, now }: ApprovalCardProps) {
  const { t } = useTranslation('f09');
  const hintId = useId();
  const form = useDecideForm(approval.id, payload, onDecided);
  const minutes = waitingMinutes(approval.createdAt, now ?? Date.now());
  return (
    <section className="ap-card" tabIndex={decided ? undefined : 0} aria-label={t('card.label', { title: approval.title })} aria-describedby={decided ? undefined : hintId} onKeyDown={decided ? undefined : form.onKeyDown}>
      <header className="ap-head">
        <h3>{t('card.label', { title: approval.title })}</h3>
        {!decided && <span className="ap-wait">{t('card.waiting', { count: minutes })}</span>}
      </header>
      {payload.kind === 'policy_override' ? (
        <PolicyTable violations={payload.violations} onOpen={onOpen} />
      ) : (
        <ReviewBlocks sessionId={approval.sessionId} approvalId={approval.id} payload={payload} onOpen={onOpen} />
      )}
      {decided ? (
        <DecidedFooter decided={decided} />
      ) : (
        <>
          <p id={hintId} className="visually-hidden">
            {t('decide.keysHint')}
          </p>
          <DecideForm form={form} policy={payload.kind === 'policy_override'} />
        </>
      )}
    </section>
  );
}
