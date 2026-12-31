// Màn "Đăng lên PR" (F10 R21–R23; T-10-65): chọn, sửa, xem đúng chữ sẽ gửi, rồi tự bấm.
import { type ApiOutput, type PrReviewDraft, type SessionDetail } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { DialogShell } from '../../components/DialogFrame.tsx';
import { PrLink } from '../../components/PrLink.tsx';
import { toApiError } from '../../engine/transport.ts';
import { isLanguage } from '../../i18n/i18n.ts';
import { afterFound, type Edits, NO_EDITS } from './edits.ts';
import { compose, isPicked, movedReason, pickKey, textOf } from './post-model.ts';
import { PostActions } from './PostActions.tsx';
import { PostItem } from './PostItem.tsx';
import { PostPreview } from './PostPreview.tsx';
import { usePrPost } from './usePrPost.ts';
import './post.css';

export interface PostDialogProps {
  sessionId: SessionDetail['id'];
  edits: Edits;
  onEdits(next: Edits): void;
}
type Post = ReturnType<typeof usePrPost>;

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
  const { items, post: shown, problems } = compose(draft, edits, isLanguage(i18n.language) ? i18n.language : 'vi');
  const send = (allowPrHead: string | null) => {
    // Lần trước chưa chắc đã đăng thì lần bấm này chỉ kiểm tra lại: lời đã gửi vẫn là của lần trước.
    if (draft.last?.state !== 'unknown') onEdits({ ...edits, sent: edits.summary });
    post.mutate({ items, summary: edits.summary, postId: draft.postId, shown, allowPrHead });
  };
  return (
    <>
      <div className="sh-dialog-body">
        <Head draft={draft} query={query} />
        <ul className="pp-list" aria-label={t('post.list')}>
          {draft.items.map((item, i) => (
            <PostItem
              key={item.id} item={item} n={i + 1} picked={isPicked(edits, item)} text={textOf(edits, item)} moved={movedReason(draft, item)}
              onPick={(on) => onEdits({ ...edits, picked: new Map(edits.picked).set(pickKey(item), on) })}
              onText={(text) => onEdits({ ...edits, texts: new Map(edits.texts).set(item.id, text) })}
            />
          ))}
        </ul>
        <DialogField label={t('post.summary')}>
          {(control) => <textarea {...control} rows={3} value={edits.summary} onChange={(e) => onEdits({ ...edits, summary: e.target.value })} />}
        </DialogField>
        {draft.account !== null && <PostPreview post={shown} account={draft.account} />}
      </div>
      <PostActions draft={draft} items={items} problems={problems} edits={edits} onEdits={onEdits} reading={query.isFetching} post={post} onSend={send} />
    </>
  );
}

export function PostDialog({ sessionId, edits, onEdits }: PostDialogProps) {
  const { t } = useTranslation('f10');
  const { draft, post } = usePrPost(sessionId, (result) => onEdits(result === 'posted' ? NO_EDITS : afterFound(edits)));
  return (
    <DialogShell title={t('post.title')} description={post.data ? undefined : t('post.hint')} className="sh-dialog-wide pp-dialog">
      {post.data ? <Done {...post.data} />
        : draft.data ? <Form draft={draft.data} query={draft} post={post} edits={edits} onEdits={onEdits} />
          : draft.error ? <p role="alert" className="sh-error-line">{t('post.loadFailed', { code: toApiError(draft.error).code })}</p>
            : <p role="status">{t('picker.reading')}</p>}
    </DialogShell>
  );
}
