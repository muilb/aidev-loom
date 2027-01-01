// Một nhận xét ở màn "Đăng lên PR" (F10 R21, R22; T-10-65): chọn hay bỏ, sửa chữ, và vì sao nó nằm ở phần chung.
import type { PrReviewDraftItem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../components/HiddenText.tsx';
import type { MovedReason } from './post-model.ts';

export interface PostItemProps {
  item: PrReviewDraftItem;
  n: number;
  picked: boolean;
  text: string;
  moved: MovedReason | null;
  onPick(on: boolean): void;
  onText(text: string): void;
}

export function PostItem({ item, n, picked, text, moved, onPick, onText }: PostItemProps) {
  const { t } = useTranslation('f10');
  const { file, line, severity } = item;
  return (
    <li className="sh-card">
      <label className="sh-line">
        <input type="checkbox" checked={picked} onChange={(e) => onPick(e.target.checked)} />
        <strong>{t('post.item', { n })}</strong>{' '}
        <span>{t(`f03:checks.severity.${severity}`)}</span>{' '}
        {file !== null && <code><HiddenText text={line === null ? file : `${file}:${line}`} /></code>}{' '}
        {item.posted && <span className="sh-badge" data-tone="ok">{t('post.tag.posted')}</span>}
        {item.dismissed && <span className="sh-badge">{t('post.tag.dismissed')}</span>}
      </label>
      {picked ? <textarea className="sh-input pp-text" aria-label={t('post.text', { n })} value={text} onChange={(e) => onText(e.target.value)} /> : <Body text={text} />}
      {picked && moved !== null && <p className="sh-hint">{t('post.moved', { reason: t(`post.movedReason.${moved}`) })}</p>}
    </li>
  );
}
