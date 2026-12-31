// Thẻ duyệt dùng chung (F09 §5, T-09-08) cho màn session (F03) và màn Cần bạn: khối tóm tắt theo `show`, dòng Jev,
// dòng base, bảng vi phạm policy, ô nhận xét và các nút quyết định. Phím A / C / R chỉ chạy khi focus nằm trong thẻ
// (không tính lúc đang gõ trong ô nhận xét, AC-09-07). Jev và base chỉ hiển thị, không đổi trạng thái (INV-15).
// `decided` → hiện lại read-only ở tab Sự kiện (R8).
import { COMMENT_MAX_CHARS, MIN_REASON_CHARS, type ApprovalDecision } from '@aidev/contracts';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ConcernLine, PolicyTable, ReviewBlocks, type OpenTarget } from './blocks.tsx';
import { isHidden } from './visible.ts';
import { cardDecisions, commentError, decisionForKey, DECISION_KEYS, waitingMinutes, type CardPayload, type CommentError } from './model.ts';
import { useConcerns, type ConcernsState } from './useConcerns.ts';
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
  /** Ô nhận xét đang ẩn (thẻ dạng thanh, F03 R3b) mà người dùng chọn nút cần nhận xét → mở thẻ thay vì gửi. */
  onExpand?: (() => void) | undefined;
  /** Mốc "bây giờ" (ms) để tính số phút chờ; mặc định `Date.now()`. */
  now?: number | undefined;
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
function useDecideForm(approvalId: string, payload: CardPayload, onDecided: ApprovalCardProps['onDecided'], onExpand: ApprovalCardProps['onExpand']) {
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<CommentError | null>(null);
  const { state, decide } = useDecide(approvalId, onDecided);
  const allowed = cardDecisions(payload);
  const locked = state.status === 'sending' || state.status === 'done' || state.status === 'conflict';
  const submit = (decision: ApprovalDecision) => {
    if (locked) return;
    if (decision !== 'approve' && onExpand && isHidden(commentRef.current)) {
      onExpand();
      return;
    }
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
  return { commentRef, comment, setComment, error, state, allowed, locked, submit, onKeyDown };
}

type DecideFormState = ReturnType<typeof useDecideForm>;

interface DecideFormProps {
  form: DecideFormState;
  policy: boolean;
  /** Vấn đề của thẻ plan / changes (R15); thẻ policy không có nút Duyệt nên không có. */
  concerns?: ConcernsState;
  onOpen?: OpenTarget | undefined;
}

/** R15: Duyệt chỉ là nút chính khi biết chắc không có vấn đề; đang tải hoặc lỗi → nút thường. Không chặn gì. */
function DecideForm({ form, policy, concerns, onOpen }: DecideFormProps) {
  const { t } = useTranslation('f09');
  const commentId = useId();
  const errorId = useId();
  const concernsId = useId();
  const noConcern = concerns?.concerns?.length === 0;
  const { error, state, locked } = form;
  const label = (d: ApprovalDecision) => {
    const key = DECISION_KEYS[d];
    return key === undefined ? t(`decide.${d}`) : t('decide.withKey', { label: t(`decide.${d}`), key: key.toUpperCase() });
  };

  return (
    <div className="ap-form">
      {concerns && <ConcernLine id={concernsId} state={concerns} onOpen={onOpen} />}
      <label htmlFor={commentId}>{policy ? t('decide.reason', { min: MIN_REASON_CHARS }) : t('decide.comment')}</label>
      <textarea
        className="sh-input"
        id={commentId}
        ref={form.commentRef}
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
          <button
            key={d}
            type="button"
            className={d === 'approve' && noConcern ? 'sh-btn sh-btn-primary' : 'sh-btn'}
            disabled={locked}
            aria-keyshortcuts={DECISION_KEYS[d]?.toUpperCase()}
            aria-describedby={d === 'approve' && concerns && !noConcern ? concernsId : undefined}
            onClick={() => form.submit(d)}
          >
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

function ReviewDecideForm({ approval, headSha, ...rest }: { approval: ApprovalCardInfo; headSha: string | null; form: DecideFormState; onOpen: OpenTarget | undefined }) {
  return <DecideForm {...rest} policy={false} concerns={useConcerns(approval.sessionId, approval.id, headSha)} />;
}

/**
 * Thẻ duyệt. Thân thẻ có `key={approval.id}`: đổi sang approval khác trên cùng chỗ đặt (màn Cần bạn, tab Sự kiện)
 * thì nhận xét, lỗi và trạng thái gửi của approval cũ không mang sang.
 */
export function ApprovalCard(props: ApprovalCardProps) {
  return <ApprovalCardBody key={props.approval.id} {...props} />;
}

function ApprovalCardBody({ approval, payload, decided, onOpen, onDecided, onExpand, now }: ApprovalCardProps) {
  const { t } = useTranslation('f09');
  const hintId = useId();
  const form = useDecideForm(approval.id, payload, onDecided, onExpand);
  const minutes = waitingMinutes(approval.createdAt, now ?? Date.now());
  return (
    <section className="ap-card" tabIndex={decided ? undefined : 0} aria-label={t('card.label', { title: approval.title })} aria-describedby={decided ? undefined : hintId} onKeyDown={decided ? undefined : form.onKeyDown}>
      <header className="ap-head">
        <h3>{t('card.label', { title: approval.title })}</h3>
        {!decided && <span className="ap-wait">{t('card.waiting', { count: minutes })}</span>}
      </header>
      <div className="ap-body">
        {payload.kind === 'policy_override' ? (
          <>
            <p className="ap-line ap-summary ap-bar-only">{t('concern.policy', { count: payload.violations.length })}</p>
            <PolicyTable violations={payload.violations} onOpen={onOpen} />
          </>
        ) : (
          <ReviewBlocks sessionId={approval.sessionId} approvalId={approval.id} payload={payload} onOpen={onOpen} findings={!decided} />
        )}
      </div>
      {decided ? (
        <DecidedFooter decided={decided} />
      ) : (
        <>
          <p id={hintId} className="visually-hidden">
            {t('decide.keysHint')}
          </p>
          {payload.kind === 'policy_override' ? <DecideForm form={form} policy /> : <ReviewDecideForm approval={approval} headSha={payload.headSha} form={form} onOpen={onOpen} />}
        </>
      )}
    </section>
  );
}
