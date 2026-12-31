// Điều kiện xong AI đề xuất, cạnh điều kiện đang có của thẻ (F17 R49; T-17-90). Nhận từng thẻ; nhận là lưu vào thẻ như sửa tay (R5).
import type { Card, SprintPlan } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { cardSaved } from '../plan/plan-model.ts';
import { useBoardCommand } from '../useBoardCommand.ts';
import { fitCriteria, withCriteria } from './suggest-model.ts';

export interface SuggestedCriteriaProps {
  projectId: string;
  items: readonly { card: Card; add: string[] }[];
  codeOf(card: Card): string;
  /** Mất kết nối hoặc khối cũ: chỉ xem. */
  readOnly: boolean;
  /** Thẻ đang ở trong kế hoạch thì kế hoạch dùng luôn bản vừa lưu. */
  editPlan(change: (plan: SprintPlan) => SprintPlan): void;
}

export function SuggestedCriteria({ projectId, items, codeOf, readOnly, editPlan }: SuggestedCriteriaProps) {
  const { t } = useTranslation('f17');
  const title = useRef<HTMLHeadingElement>(null);
  const [done, setDone] = useState<{ card: string; count: number } | null>(null);
  const [saving, setSaving] = useState<{ card: Card; add: string[] } | null>(null);
  const { run, pending, error } = useBoardCommand('board.card.save', projectId, ({ draft }) => {
    if (!saving) return;
    editPlan((p) => cardSaved(p, saving.card, draft));
    setDone({ card: codeOf(saving.card), count: saving.add.length });
    // Nhận xong thì dòng này biến mất cùng nút vừa bấm (NFR-09).
    title.current?.focus();
  });
  const accept = (card: Card, add: string[]) => {
    setDone(null);
    setSaving({ card, add });
    run({ projectId, cardId: card.id, expectedRev: card.rev, draft: withCriteria(card, add), suggested: add });
  };
  if (items.length === 0 && done === null) return null;
  return (
    <section className="bd-suggest-part">
      <h4 ref={title} tabIndex={-1}>{t('suggest.criteria')}</h4>
      <p role="status" className="sh-hint">{done && t('suggest.criteriaAdded', done)}</p>
      <ul>
        {items.map(({ card, add }) => {
          const { fit, over } = fitCriteria(card, add);
          const code = codeOf(card);
          return (
            <li key={card.id}>
              <strong>{code}</strong> <bdi>{visibleName(card.title)}</bdi>
              <ul className="bd-suggest-criteria">
                {card.criteria.map((c, i) => <li key={i} className="sh-hint"><bdi>{visibleName(c)}</bdi></li>)}
                {fit.map((c) => (
                  <li key={c}>
                    <ins><bdi>{visibleName(c)}</bdi></ins> <span className="sh-badge">{t('suggest.new')}</span>
                  </li>
                ))}
              </ul>
              {over > 0 && <p className="sh-warn-line">{t('suggest.criteriaOver', { count: over })}</p>}
              {error !== undefined && saving?.card.id === card.id && <p role="alert" className="sh-error-line">{error}</p>}
              {fit.length > 0 && (
                <button type="button" className="sh-btn" disabled={readOnly || pending} onClick={() => accept(card, fit)}>
                  {t('suggest.criteriaAccept', { count: fit.length, card: code })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
