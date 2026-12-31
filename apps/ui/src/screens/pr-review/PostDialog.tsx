// Màn "Đăng lên PR" (F10 R21–R23; T-10-65): chọn, sửa, xem đúng chữ sẽ gửi, rồi tự bấm. Nạp khi mở (`PostButton`).
import { type ApiOutput, type PrReviewDraft, type PrReviewPostProblem, type SessionDetail } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { DialogShell } from '../../components/DialogFrame.tsx';
import { PrLink } from '../../components/PrLink.tsx';
import { visibleCode } from '../../components/visibleText.ts';
import { toApiError } from '../../engine/transport.ts';
import { isLanguage } from '../../i18n/i18n.ts';
import { type Edits, NO_EDITS } from './edits.ts';
import { blockOf, compose, isPicked, movedReason, textOf } from './post-model.ts';
import { PostItem } from './PostItem.tsx';
import { PostPreview } from './PostPreview.tsx';
import { usePrPost } from './usePrPost.ts';

export interface PostDialogProps {
  sessionId: SessionDetail['id'];
  edits: Edits;
  onEdits(next: Edits): void;
}
type Post = ReturnType<typeof usePrPost>;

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

function Done({ result, reviewUrl, count }: ApiOutput<'pr.review.post'>) {
  const { t } = useTranslation('f10');
  return (
    <>
      <div className="sh-dialog-body">
        <p role="status">{t(`post.done.${result}`, { count })}</p>
        <p><PrLink url={reviewUrl} /></p>
      </div>
      <div className="dlg-actions">
        <Dialog.Close asChild><button type="button" className="sh-btn sh-btn-primary">{t('picker.close')}</button></Dialog.Close>
      </div>
    </>
  );
}

function Head({ draft, query }: { draft: PrReviewDraft; query: Post['draft'] }) {
  const { t } = useTranslation('f10');
  return (
    <>
      <div className="sh-line">
        <span>{t('result.head', { number: draft.number, sha: draft.headSha.slice(0, 7) })}</span>
        <PrLink url={draft.prUrl} />
        <button type="button" className="sh-btn" disabled={query.isFetching} onClick={() => void query.refetch()}>{t('picker.reload')}</button>
        <span role="status">{query.isFetching && t('picker.reading')}</span>
      </div>
      {draft.last?.state === 'posted' && draft.last.reviewUrl !== null && <p>{t('post.last')} <PrLink url={draft.last.reviewUrl} /></p>}
      {draft.diff === null && <p className="sh-warn-line">{t('post.noDiff')}</p>}
    </>
  );
}

function Form({ draft, query, post, edits, onEdits }: { draft: PrReviewDraft; query: Post['draft']; post: Post['post'] } & Pick<PostDialogProps, 'edits' | 'onEdits'>) {
  const { t, i18n } = useTranslation('f10');
  const problemText = useProblemText(draft.items);
  const failText = useFailText();
  const { items, post: shown, problems } = compose(draft, edits, isLanguage(i18n.language) ? i18n.language : 'vi');
  const block = blockOf(draft, edits.allowed);
  const newCommits = draft.newCommits ?? 0;
  const unknown = draft.last?.state === 'unknown';
  const asks = !unknown && draft.state === 'open' && newCommits > 0;
  const send = () => post.mutate({ items, summary: edits.summary, postId: draft.postId, shown, allowNewCommits: asks && edits.allowed >= newCommits });
  return (
    <>
      <div className="sh-dialog-body">
        <Head draft={draft} query={query} />
        <ul className="pp-list" aria-label={t('post.list')}>
          {draft.items.map((item, i) => (
            <PostItem
              key={item.id} item={item} n={i + 1} picked={isPicked(edits, item)} text={textOf(edits, item)} moved={movedReason(draft, item)}
              onPick={(on) => onEdits({ ...edits, picked: new Map(edits.picked).set(item.id, on) })}
              onText={(text) => onEdits({ ...edits, texts: new Map(edits.texts).set(item.id, text) })}
            />
          ))}
        </ul>
        <DialogField label={t('post.summary')}>
          {(control) => <textarea {...control} rows={3} value={edits.summary} onChange={(e) => onEdits({ ...edits, summary: e.target.value })} />}
        </DialogField>
        {draft.account !== null && <PostPreview post={shown} account={draft.account} />}
      </div>
      <div className="dlg-actions">
        <div className="pp-why">
          <div role="status">
            {unknown && <p className="sh-warn-line">{t('post.unknown')}</p>}
            {problems.map((p, i) => <p key={i} className="sh-warn-line">{problemText(p)}</p>)}
            {block !== null && block !== 'newCommits' && <p className="sh-warn-line">{t(`post.block.${block}`)}</p>}
            {asks && (
              <label className="sh-warn-line">
                <input type="checkbox" checked={edits.allowed >= newCommits} onChange={(e) => onEdits({ ...edits, allowed: e.target.checked ? newCommits : 0 })} /> {t('post.newCommits', { count: newCommits })}
              </label>
            )}
          </div>
          {post.error && <p className="sh-error-line" role="alert">{failText(post.error)}</p>}
        </div>
        <Dialog.Close asChild><button type="button" className="sh-btn">{t('picker.close')}</button></Dialog.Close>
        <button type="button" className="sh-btn sh-btn-primary" disabled={block !== null || problems.length > 0 || query.isFetching || post.isPending} onClick={send}>
          {t(post.isPending ? 'post.sending' : unknown ? 'post.recheck' : 'post.send', { count: items.length })}
        </button>
      </div>
    </>
  );
}

export function PostDialog({ sessionId, edits, onEdits }: PostDialogProps) {
  const { t } = useTranslation('f10');
  const { draft, post } = usePrPost(sessionId, () => onEdits(NO_EDITS));
  return (
    <DialogShell title={t('post.title')} description={post.data ? undefined : t('post.hint')} className="sh-dialog-wide pp-dialog">
      {post.data ? <Done {...post.data} />
        : draft.data ? <Form draft={draft.data} query={draft} post={post} edits={edits} onEdits={onEdits} />
          : draft.error ? <p role="alert" className="sh-error-line">{t('post.loadFailed', { code: toApiError(draft.error).code })}</p>
            : <p role="status">{t('picker.reading')}</p>}
    </DialogShell>
  );
}
