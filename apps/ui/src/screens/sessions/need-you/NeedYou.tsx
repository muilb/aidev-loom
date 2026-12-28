// Khung thẻ "Cần bạn" của màn session (F03 R3): ghim trên các tab khi session `waiting`. Chỉ chọn thẻ theo loại approval
// và nối nút xem chi tiết với tab; duyệt, gửi form, phím A / C / R, `conflict` là việc của thẻ (components/approval).
// Cột hay thanh (R3b) do CSS chọn theo bề rộng khung chính, một cây DOM: đổi mốc không dựng lại thẻ.
// Đích `approval` của lần điều hướng (Ctrl+Shift+N, F16 R13) → focus vào thẻ.
import type { ApprovalView, Id, SessionDetail } from '@aidev/contracts';
import { useEffect, useImperativeHandle, useRef, useState, type FocusEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { ApprovalCard } from '../../../components/approval/ApprovalCard.tsx';
import type { OpenTarget } from '../../../components/approval/blocks.tsx';
import { DecisionCard } from '../../../components/approval/DecisionCard.tsx';
import { InputCard } from '../../../components/approval/InputCard.tsx';
import { isHidden } from '../../../components/approval/visible.ts';
import { toApiError } from '../../../engine/transport.ts';
import { useScreenTarget } from '../../../shell/context.tsx';
import { STATE_LABEL, STATE_SYMBOL, displayState } from '../common/status.ts';
import { useNow } from '../common/useNow.ts';
import { visibleName } from '../common/visibleText.ts';
import { useChildren } from './useChildren.ts';
import { usePendingApproval } from './usePendingApproval.ts';
import './need-you.css';

function LoadFailed({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const { t } = useTranslation('f03');
  return (
    <p className="ny-error" role="alert">
      {t('needYou.loadFailed', { code: toApiError(error).code })}{' '}
      <button type="button" className="sh-btn" onClick={onRetry}>
        {t('needYou.retry')}
      </button>
    </p>
  );
}

function Card({ view, onOpen, onExpand }: { view: ApprovalView; onOpen: OpenTarget; onExpand: () => void }) {
  const { t } = useTranslation('f03');
  // Số phút chờ trên thẻ.
  const now = useNow(view.state === 'pending', 30_000);
  const { approval, payload, decision } = view;
  if (view.state === 'pending') {
    if (payload.kind === 'input') return <InputCard approval={approval} payload={payload} now={now} />;
    if (payload.kind === 'decision') return <DecisionCard approval={approval} payload={payload} now={now} />;
    // Đề xuất memory có thẻ ở Phase 3 (T-09-11).
    if (payload.kind === 'memory_proposal') return <p>{t('needYou.unsupported', { title: visibleName(approval.title) })}</p>;
    return <ApprovalCard approval={approval} payload={payload} onOpen={onOpen} onExpand={onExpand} now={now} />;
  }
  if (decision !== null && decision.decision !== 'submit' && (payload.kind === 'plan' || payload.kind === 'changes' || payload.kind === 'policy_override')) {
    return <ApprovalCard approval={approval} payload={payload} onOpen={onOpen} decided={{ decision: decision.decision, comment: decision.comment }} />;
  }
  return <p role="status">{t(`needYou.closed.${view.state}`, { title: visibleName(approval.title) })}</p>;
}

/** Focus vào thẻ trong `root`: thẻ có nút thì vào thẻ (để dùng phím A / C / R), form thì vào ô đầu tiên (đang thu gọn thì `expand`). */
function focusCard(root: HTMLElement | null, expand: () => void): void {
  const el = root?.querySelector<HTMLElement>('.ap-card[tabindex="0"], .ap-card :is(input, textarea, select)');
  if (el && isHidden(el)) return expand();
  el?.scrollIntoView?.({ block: 'nearest' });
  el?.focus();
}

/**
 * Thẻ + focus khi là đích điều hướng. `open` chỉ có tác dụng ở dạng thanh (R3b). Đang viết ở ô nào của thẻ thì coi như đã mở,
 * để kéo cửa sổ hẹp lại không ẩn mất ô đó.
 */
function TargetCard({ view, onOpen, focusRef }: { view: ApprovalView; onOpen: OpenTarget; focusRef: Ref<() => void> | undefined }) {
  const { t } = useTranslation('f03');
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const focusField = useRef(false);
  const pending = view.state === 'pending';
  const answer = view.payload.kind === 'input' || view.payload.kind === 'decision';
  const expand = () => {
    focusField.current = true;
    setOpen(true);
  };
  useEffect(() => {
    if (!open || !focusField.current) return;
    focusField.current = false;
    // Thẻ quyết định không có ô nhập: vào thẻ, không đặt sẵn focus ở phương án nào (F09 R11).
    const root = ref.current;
    (root?.querySelector<HTMLElement>('.ap-form :is(input, textarea, select)') ?? root?.querySelector<HTMLElement>('.ap-card'))?.focus();
  }, [open]);
  const onFocus = (e: FocusEvent) => {
    if (e.target.matches('input, textarea, select')) setOpen(true);
  };
  const focus = () => focusCard(ref.current, expand);
  useScreenTarget('approval', view.approval.id, focus);
  useImperativeHandle(focusRef, () => focus);
  return (
    <div ref={ref} className="ny-card" data-open={!pending || open} onFocus={onFocus}>
      <Card view={view} onOpen={onOpen} onExpand={expand} />
      {pending && (
        <button type="button" className="sh-btn ny-toggle" aria-expanded={open} onClick={open ? () => setOpen(false) : answer ? expand : () => setOpen(true)}>
          {t(open ? 'needYou.collapse' : answer ? 'needYou.answer' : 'needYou.expand')}
        </button>
      )}
    </div>
  );
}

function PendingApproval({ session, onOpen, focusRef }: Pick<NeedYouProps, 'session' | 'onOpen' | 'focusRef'>) {
  const { t } = useTranslation('f03');
  const q = usePendingApproval(session);
  const retry = () => void q.refetch();
  return (
    <>
      {/* Làm mới lỗi khi đã có thẻ: giữ thẻ (và nhận xét đang gõ), báo lỗi phía trên. */}
      {q.error && <LoadFailed error={q.error} onRetry={retry} />}
      {q.data && <TargetCard key={q.data.approval.id} view={q.data} onOpen={onOpen} focusRef={focusRef} />}
      {q.data === null && !q.error && (
        <p role="status">
          {t('needYou.none')}{' '}
          <button type="button" className="sh-btn" onClick={retry}>
            {t('needYou.retry')}
          </button>
        </p>
      )}
      {q.data === undefined && !q.error && <p role="status">{t('common:status.loading')}</p>}
    </>
  );
}

function Children({ session, onOpenSession }: { session: SessionDetail; onOpenSession: ((id: Id) => void) | undefined }) {
  const { t } = useTranslation('f03');
  const q = useChildren(session);
  return (
    <section className="ny-children" aria-label={t('needYou.children')}>
      <h3>{t('needYou.children')}</h3>
      {q.error && <LoadFailed error={q.error} onRetry={() => void q.refetch()} />}
      {q.data === undefined && !q.error && <p role="status">{t('common:status.loading')}</p>}
      {q.data?.length === 0 && <p>{t('needYou.noChildren')}</p>}
      {q.data !== undefined && q.data.length > 0 && (
        <ul>
          {q.data.map((c) => {
            const ds = displayState(c);
            return (
              <li key={c.id}>
                <button type="button" className={`ny-child state-${ds}`} onClick={() => onOpenSession?.(c.id)}>
                  <span className="state-symbol" aria-hidden="true">
                    {STATE_SYMBOL[ds]}
                  </span>{' '}
                  <bdi>{visibleName(c.title)}</bdi> <span className="ny-state">{t(STATE_LABEL[ds])}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export interface NeedYouProps {
  session: SessionDetail;
  /** "Xem plan / diff / kiểm tra" trên thẻ → tab tương ứng. */
  onOpen: OpenTarget;
  /** Mở session con. */
  onOpenSession?: ((id: Id) => void) | undefined;
  /** Hàm đưa focus vào thẻ (mở ra nếu đang thu gọn), cho nút "Mở thẻ duyệt" của header; `null` khi chưa có thẻ. */
  focusRef?: Ref<() => void> | undefined;
}

/** Vẽ khi session `waiting`; trạng thái khác → không có gì (thẻ và nhận xét đang gõ bị bỏ). */
export function NeedYou({ session, onOpen, onOpenSession, focusRef }: NeedYouProps) {
  if (session.state !== 'waiting' || session.waitingFor === null) return null;
  return (
    <div className="ny">
      {session.waitingFor === 'children' ? <Children session={session} onOpenSession={onOpenSession} /> : <PendingApproval session={session} onOpen={onOpen} focusRef={focusRef} />}
    </div>
  );
}
