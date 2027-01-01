// Một góp ý ở màn chọn (F10 R11, R13): chữ của người ngoài, chỉ hiện như chữ thường, không dựng Markdown / HTML, không tải gì.
import { isNewFeedback, type PrFeedbackEntry } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../components/HiddenText.tsx';
import { PrLink } from '../../components/PrLink.tsx';
import { dateTimeFormat } from '../../i18n/day.ts';

/** Đoạn code dài hơn thì thu gọn sẵn. */
const OPEN_LINES = 12;

export interface FeedbackItemProps {
  entry: PrFeedbackEntry;
  /** Mã trong yêu cầu gửi agent; vắng = chưa chọn. */
  code: string | undefined;
  /** Vừa đổi hoặc vừa thêm sau khi mở màn. */
  late: boolean;
  onPick(on: boolean): void;
}

export function FeedbackItem({ entry, code, late, onPick }: FeedbackItemProps) {
  const { t, i18n } = useTranslation('f10');
  const { item, given } = entry;
  const { at } = item;
  const review = item.reviewState === 'commented' ? undefined : item.reviewState;
  const tags = [late && 'late', given === null && isNewFeedback(entry) && 'new', item.bot && 'bot', item.ai && 'ai', item.prAuthor && 'prAuthor', review, given && (given.changed ? 'givenChanged' : 'given'), item.resolved && 'resolved', at?.outdated && 'outdated'];
  return (
    <li className="sh-card">
      <label className="sh-line">
        <input type="checkbox" checked={code !== undefined} onChange={(e) => onPick(e.target.checked)} />
        {code !== undefined && <code>{code}</code>}
        <strong><HiddenText text={item.author} /></strong>
        {at && <code><HiddenText text={at.line === undefined ? at.path : `${at.path}:${at.line}`} /></code>}
        <span className="sh-meta">{dateTimeFormat(i18n.language).format(item.createdAt)}</span>
        {tags.map((tag) => tag && <span key={tag} className="sh-badge" data-tone={tag === 'late' || tag === 'givenChanged' ? 'warn' : undefined}>{t(`tag.${tag}`)}</span>)}
      </label>
      <Body text={item.body} />
      {at && at.diffHunk !== '' && (
        <details open={at.diffHunk.split('\n').length <= OPEN_LINES}>
          <summary>{t('picker.code')}</summary>
          <HiddenText text={at.diffHunk} block />
        </details>
      )}
      <div className="sh-hint"><PrLink url={item.url} /></div>
    </li>
  );
}
