// Chọn PR (F02 R7b, F10 R17): danh sách PR đang mở, một ô vừa để lọc vừa để dán link hay gõ số. Mọi chữ của PR là dữ liệu, hiện qua `HiddenText`.
import type { PrOpenItem } from '@aidev/contracts';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { HiddenText } from '../../../components/HiddenText.tsx';
import { dateTimeFormat } from '../../../i18n/day.ts';
import { filterPrs, prUrlOf } from './model.ts';
import type { FromPr } from './useFromPr.ts';

const NONE: readonly PrOpenItem[] = [];

export function PrTags({ pr }: { pr: Pick<PrOpenItem, 'bot' | 'draft' | 'fork'> }) {
  const { t } = useTranslation('f10');
  return (['bot', 'draft', 'fork'] as const).map((tag) => pr[tag] && <span key={tag} className="sh-badge">{t(`start.tag.${tag}`)}</span>);
}

function PrRow({ item, onChoose }: { item: PrOpenItem; onChoose(url: string): void }) {
  const { t, i18n } = useTranslation('f10');
  return (
    <li>
      <button type="button" className="sh-btn fp-row" onClick={() => onChoose(item.prUrl)}>
        <span><strong>#{item.number}</strong> <HiddenText text={item.title} /></span>
        <span className="ns-hint">
          <HiddenText text={item.author} /> · {t('start.updated', { at: dateTimeFormat(i18n.language).format(item.updatedAt) })} <PrTags pr={item} />
        </span>
      </button>
    </li>
  );
}

export function PrPicker({ open, onReload, onChoose }: { open: FromPr['open']; onReload(): void; onChoose(url: string): void }) {
  const { t } = useTranslation('f10');
  const [query, setQuery] = useState('');
  const list = open.data?.ok ? open.data : null;
  const items = list?.items ?? NONE;
  const shown = filterPrs(items, query);
  const url = prUrlOf(query, items);
  // Link hay số của PR đã có trong danh sách thì chọn ở danh sách.
  const direct = url !== undefined && !shown.some((i) => i.prUrl === url) ? url : undefined;
  const error = open.data?.ok === false ? open.data.error : open.isError ? 'failed' : null;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const only = url ?? (shown.length === 1 ? shown[0]?.prUrl : undefined);
    if (only !== undefined) onChoose(only);
  };
  return (
    <>
      <div className="fp-line">
        <input type="search" className="sh-input" aria-label={t('start.find')} placeholder={t('start.findShort')} value={query} spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
        <button type="button" className="sh-btn" disabled={open.isFetching} onClick={onReload}>{t('picker.reload')}</button>
      </div>
      <p className="ns-hint" role="status">{open.isFetching ? t('start.listing') : list && t('start.count', { count: shown.length })}</p>
      {error !== null && <p className="ns-error" role="alert">{t(`reason.${error}`)} {t('start.pasteLink')}</p>}
      {direct !== undefined && <button type="button" className="sh-btn" onClick={() => onChoose(direct)}>{t('start.useLink', { url: direct })}</button>}
      {shown.length > 0 && <ul className="fp-list" aria-label={t('start.list')}>{shown.map((i) => <PrRow key={i.prUrl} item={i} onChoose={onChoose} />)}</ul>}
      {list?.more && <p className="ns-hint">{t('start.more')}</p>}
    </>
  );
}
