// Chân hộp "Đăng lên PR" (F10 R21–R23; T-10-65): vì sao chưa đăng được, ô đồng ý khi PR có commit mới, câu lỗi, và nút.
import type { PrReviewDraft, PrReviewItem, PrReviewPostProblem } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { visibleCode } from '../../components/visibleText.ts';
import { toApiError } from '../../engine/transport.ts';
import type { Edits } from './edits.ts';
import { blockOf } from './post-model.ts';

export interface PostActionsProps {
  draft: PrReviewDraft;
  items: readonly PrReviewItem[];
  problems: readonly PrReviewPostProblem[];
  edits: Edits;
  onEdits(next: Edits): void;
  /** Đang đọc lại PR. */
  reading: boolean;
  post: { isPending: boolean; error: unknown };
  onSend(allowPrHead: string | null): void;
}

function useProblemText(items: PrReviewDraft['items']) {
  const { t, i18n } = useTranslation('f10');
  const num = (n: number) => n.toLocaleString(i18n.language);
  return (p: PrReviewPostProblem): string => {
    if (p.reason === 'no_items') return t('post.problem.no_items');
    const n = 'id' in p ? items.findIndex((i) => i.id === p.id) + 1 : 0;
    if (p.reason === 'item_empty') return t('post.problem.item_empty', { n });
    return t(`post.problem.${p.reason}`, { n, limit: num(p.limit), actual: num(p.actual) });
  };
}

function useFailText() {
  const { t, i18n } = useTranslation('f10');
  return (err: unknown): string => {
    const { code, reason, message } = toApiError(err);
    if (reason === 'rejected') return t('post.fail.rejected', { message: visibleCode(message) });
    return reason && i18n.exists(`f10:post.fail.${reason}`) ? t(`post.fail.${reason}` as 'post.fail.unconfirmed') : t('post.failed', { code });
  };
}

export function PostActions({ draft, items, problems, edits, onEdits, reading, post, onSend }: PostActionsProps) {
  const { t } = useTranslation('f10');
  const problemText = useProblemText(draft.items);
  const failText = useFailText();
  const block = blockOf(draft, edits.allowed);
  const newCommits = draft.newCommits ?? 0;
  const unknown = draft.last?.state === 'unknown';
  // Vừa gửi mà chưa chắc thì câu lỗi đã nói đủ; mở lại hộp mới cần câu nhắc này.
  const justFailed = post.error != null && toApiError(post.error).reason === 'unconfirmed';
  const asks = !unknown && draft.state === 'open' && newCommits > 0;
  const agreed = edits.allowed === draft.prHead;
  return (
    <div className="dlg-actions">
      <div className="pp-why">
        <div role="status">
          {unknown && !justFailed && <p className="sh-warn-line">{t('post.unknown')}</p>}
          {problems.map((p, i) => <p key={i} className="sh-warn-line">{problemText(p)}</p>)}
          {block !== null && block !== 'newCommits' && <p className="sh-warn-line">{t(`post.block.${block}`)}</p>}
          {asks && (
            <label className="sh-warn-line">
              <input type="checkbox" checked={agreed} onChange={(e) => onEdits({ ...edits, allowed: e.target.checked ? draft.prHead : null })} /> {t('post.newCommits', { count: newCommits })}
            </label>
          )}
        </div>
        {post.error != null && <p className="sh-error-line" role="alert">{failText(post.error)}</p>}
      </div>
      <Dialog.Close asChild><button type="button" className="sh-btn">{t('picker.close')}</button></Dialog.Close>
      <button type="button" className="sh-btn sh-btn-primary" disabled={block !== null || problems.length > 0 || reading || post.isPending} onClick={() => onSend(asks ? edits.allowed : null)}>
        {t(post.isPending ? 'post.sending' : unknown ? 'post.recheck' : 'post.send', { count: items.length })}
      </button>
    </div>
  );
}
