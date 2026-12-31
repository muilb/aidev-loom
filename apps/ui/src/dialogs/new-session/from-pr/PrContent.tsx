// "Nội dung từ PR" dưới ô yêu cầu (F10 R19): đúng chữ sẽ gửi, từng nhóm và từng mục bỏ chọn được. Chữ của người ngoài chỉ hiện như chữ thường.
import { PR_SOURCE_LIMITS } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../../components/HiddenText.tsx';
import { dateTimeFormat } from '../../../i18n/day.ts';
import { chooseGroup, isChosen, type PrChoices, type PrGroup, type PrItem } from './model.ts';
import type { FromPr } from './useFromPr.ts';

const EXCERPT = 120;
const excerpt = (text: string): string => {
  const line = text.trim().split('\n', 1)[0] ?? '';
  return line.length > EXCERPT ? `${line.slice(0, EXCERPT)}…` : line;
};

function ItemRow({ item, on, onChoose }: { item: PrItem; on: boolean; onChoose(c: PrChoices): void }) {
  const { t, i18n } = useTranslation('f10');
  const { who } = item;
  return (
    <li>
      <label>
        <input type="checkbox" checked={on} onChange={(e) => onChoose({ [item.id]: e.target.checked })} />{' '}
        {who && <><strong><HiddenText text={who.author} /></strong> <span className="ns-hint">{dateTimeFormat(i18n.language).format(who.at)}</span> </>}
        {who?.bot && <span className="sh-badge">{t('tag.bot')}</span>}
        {who?.place !== undefined && <code><HiddenText text={who.place} /></code>}{' '}
        <HiddenText text={excerpt(item.text)} />
        {item.hidden && <> <span className="sh-badge" data-tone="warn">{t('start.hidden')}</span></>}
      </label>
    </li>
  );
}

function Group({ group, choices, onChoose }: { group: PrGroup; choices: PrChoices; onChoose(c: PrChoices): void }) {
  const { t } = useTranslation('f10');
  const count = group.items.filter((i) => isChosen(i, choices)).length;
  return (
    <fieldset className="fp-group">
      <legend>
        <label>
          <input
            type="checkbox"
            checked={count > 0}
            disabled={count === 0 && group.items.every((i) => i.hidden)}
            ref={(el) => void (el && (el.indeterminate = count > 0 && count < group.items.length))}
            onChange={(e) => onChoose(chooseGroup(group, e.target.checked))}
          />{' '}
          {t(`start.group.${group.id}`)} <span className="ns-hint">{t('start.chosen', { count, total: group.items.length })}</span>
        </label>
      </legend>
      <ul className="fp-items">{group.items.map((i) => <ItemRow key={i.id} item={i} on={isChosen(i, choices)} onChoose={onChoose} />)}</ul>
    </fieldset>
  );
}

export function PrContent({ pr: { source, text, groups, choices, choose, over } }: { pr: FromPr }) {
  const { t, i18n } = useTranslation('f10');
  if (!source || !text) return null;
  const num = (n: number) => n.toLocaleString(i18n.language);
  return (
    <section className="fp-content" aria-label={t('start.content')}>
      <strong>{t('start.content')}</strong>
      {groups.map((g) => <Group key={g.id} group={g} choices={choices} onChoose={choose} />)}
      {source.hasOlder && <p className="ns-hint">{t('picker.older')}</p>}
      {source.skipped > 0 && <p className="ns-warn">{t('start.skipped', { count: source.skipped })}</p>}
      {text.dropped.length > 0 && <p className="ns-warn">{t('start.dropped', { count: text.dropped.length })}</p>}
      {over > 0 && <p className="ns-error" role="alert">{t('start.tooLong', { over: num(over) })}</p>}
      <span className="ns-hint">{t('picker.preview')} · {t('picker.length', { used: num(text.text.length), max: num(PR_SOURCE_LIMITS.file) })}</span>
      <div className="fp-text" role="group" tabIndex={0} aria-label={t('picker.preview')}><Body text={text.text} /></div>
    </section>
  );
}
