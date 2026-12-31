// Hộp Bỏ qua / Mở lại finding trên khối checks của thẻ duyệt (F09 R12, T-09-17) và trên thẻ bước tự báo chưa đạt (F06 §5). Danh sách từ `session.findings` (finding
// đã lưu, có `id`); "Bỏ qua" bắt buộc lý do ≥ 10 ký tự; finding `dismissed` hiện gạch, kèm lý do và nút "Mở lại"
// (F03 R13 / AC-03-12, 02 §10.3). Chỉ là command UI (INV-10); không đổi quyết định của thẻ (INV-15).
import { COMMENT_MAX_CHARS, MAX_PAGE_LIMIT, MIN_REASON_CHARS, type FindingView } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { whileOpen } from '../../engine/while-open.ts';
import { visibleCode, visibleName } from '../visibleText.ts';
import { CARD_FINDING_STATES, CARD_FINDINGS_LIMIT, dismissReasonOk, findingAction } from './findings.ts';
import { useFindingAction, type FindingActionState } from './useFindingAction.ts';

function StateLabel({ f }: { f: FindingView }) {
  const { t } = useTranslation('f09');
  if (f.state === 'marked_resolved' && f.markedProbability !== null) return <>{t('findings.state.marked_resolved', { p: f.markedProbability.toFixed(2) })}</>;
  return <>{t(`findings.state.${f.state}`)}</>;
}

function DismissForm({ finding, busy, onSubmit, onCancel }: { finding: FindingView; busy: boolean; onSubmit: (reason: string) => void; onCancel: () => void }) {
  const { t } = useTranslation('f09');
  const reasonId = useId();
  const errorId = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState(false);
  const submit = () => {
    const ok = dismissReasonOk(reason);
    setError(!ok);
    if (ok) onSubmit(reason);
  };
  return (
    <div className="ap-form ap-dismiss">
      <label htmlFor={reasonId}>{t('findings.reason', { min: MIN_REASON_CHARS, message: visibleCode(finding.message) })}</label>
      <textarea
        className="sh-input"
        id={reasonId}
        value={reason}
        rows={2}
        maxLength={COMMENT_MAX_CHARS}
        disabled={busy}
        aria-invalid={error}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => setReason(e.target.value)}
      />
      {error && (
        <p id={errorId} role="alert" className="ap-error">
          {t('findings.reasonTooShort', { min: MIN_REASON_CHARS })}
        </p>
      )}
      <p className="ap-buttons">
        <button type="button" className="sh-btn" disabled={busy} onClick={submit}>
          {t('findings.confirmDismiss')}
        </button>
        <button type="button" className="sh-btn" disabled={busy} onClick={onCancel}>
          {t('findings.cancel')}
        </button>
      </p>
    </div>
  );
}

function ActionStatus({ state }: { state: FindingActionState }) {
  const { t } = useTranslation('f09');
  if (state.status === 'conflict') return <p role="status">{t('findings.conflict')}</p>;
  if (state.status === 'failed') {
    return (
      <p role="alert" className="ap-error">
        {t('findings.failed', { code: state.error.code })}
      </p>
    );
  }
  return null;
}

function FindingRow({ f, editing, busy, onEdit, onReopen }: { f: FindingView; editing: boolean; busy: boolean; onEdit: () => void; onReopen: () => void }) {
  const { t } = useTranslation('f09');
  const action = findingAction(f.state);
  const dismissed = f.state === 'dismissed';
  const where = f.file === null ? '—' : visibleName(f.line === null ? f.file : `${f.file}:${f.line}`);
  const message = visibleCode(f.message);
  return (
    <tr className={dismissed ? 'ap-finding-dismissed' : undefined}>
      <td>{t(`f03:checks.severity.${f.severity}`)}</td>
      <td>
        <code>{where}</code>
      </td>
      <td>
        {dismissed ? <s>{message}</s> : message} <span className="ap-hint">({f.source})</span>
        {dismissed && f.note !== null && <div className="ap-hint">{t('findings.note', { note: f.note })}</div>}
      </td>
      <td>
        <StateLabel f={f} />
      </td>
      <td>
        {action === 'dismiss' && !editing && (
          <button type="button" className="sh-btn" disabled={busy} aria-label={t('findings.dismissOne', { message })} onClick={onEdit}>
            {t('findings.dismiss')}
          </button>
        )}
        {action === 'reopen' && (
          <button type="button" className="sh-btn" disabled={busy} aria-label={t('findings.reopenOne', { message })} onClick={onReopen}>
            {t('findings.reopen')}
          </button>
        )}
      </td>
    </tr>
  );
}

export interface FindingsBoxProps {
  sessionId: string;
  /** Thẻ đang chứa hộp (id của approval hay của step run): thẻ khác nhau đọc lại danh sách riêng. */
  cardId: string;
  /** Chỉ các finding này (thẻ nói về một lần chạy); vắng = mọi finding của session còn hành động được. */
  only?: readonly string[];
}

/** Khoá query có `cardId` như `ChecksSummary`; command xong làm mới mọi trang `session.findings`. */
export function FindingsBox({ sessionId, cardId, only }: FindingsBoxProps) {
  const { t } = useTranslation('f09');
  const engine = useEngine();
  const [editing, setEditing] = useState<string | null>(null);
  const { state, run } = useFindingAction((v) => {
    if (v.action === 'dismiss') setEditing(null);
  });
  const input = { sessionId, states: [...CARD_FINDING_STATES], limit: only ? MAX_PAGE_LIMIT : CARD_FINDINGS_LIMIT };
  const q = useQuery({ queryKey: ['session.findings', input, cardId], ...whileOpen(() => engine.call('session.findings', input)) });
  if (q.isError) return <p role="alert">{t('card.loadFailed', { code: toApiError(q.error).code })}</p>;
  const items = (q.data?.items ?? []).filter((f) => only === undefined || only.includes(f.id));
  const more = q.data && q.data.nextCursor !== null && <p className="ap-hint">{t('findings.more')}</p>;
  // Danh sách chỉ đọc trang đầu: finding của thẻ có thể nằm ở trang sau, nên vẫn chỉ chỗ xem.
  if (!q.data || items.length === 0) {
    return (
      <>
        {more}
        <ActionStatus state={state} />
      </>
    );
  }
  const busy = state.status === 'sending';
  const editingFinding = items.find((f) => f.id === editing && findingAction(f.state) === 'dismiss');
  return (
    <div className="ap-findings">
      <table className="ap-policy">
        <caption>{t('findings.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('findings.severity')}</th>
            <th scope="col">{t('findings.location')}</th>
            <th scope="col">{t('findings.message')}</th>
            <th scope="col">{t('findings.stateHead')}</th>
            <th scope="col">
              <span className="visually-hidden">{t('findings.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((f) => (
            <FindingRow
              key={f.id}
              f={f}
              editing={editingFinding?.id === f.id}
              busy={busy}
              onEdit={() => setEditing(f.id)}
              onReopen={() => run({ action: 'reopen', findingId: f.id })}
            />
          ))}
        </tbody>
      </table>
      {editingFinding && (
        <DismissForm
          key={editingFinding.id}
          finding={editingFinding}
          busy={busy}
          onSubmit={(reason) => run({ action: 'dismiss', findingId: editingFinding.id, reason })}
          onCancel={() => setEditing(null)}
        />
      )}
      {more}
      <ActionStatus state={state} />
    </div>
  );
}
