// Thẻ đã quyết định, gom ở cuối tab Sự kiện (F03 R7, F09 R8): mỗi thẻ một dòng, bung ra mới đọc `approval.get`, để trang 200
// event không kéo theo một loạt lần đọc. Chỉ gồm thẻ của các event đã tải.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TimeText } from '../../../components/TimeText.tsx';
import type { OpenTarget } from '../../../components/approval/blocks.tsx';
import { DecidedApproval } from './DecidedApproval.tsx';
import type { DecidedCardRef } from './model.ts';

/** Thẻ cần mở (nút "Xem thẻ" ở hàng event); object mới cho mỗi lần bấm. */
export type ShowCard = { approvalId: string } | null;

function CardRow({ card, fmt, show, onOpen }: { card: DecidedCardRef; fmt: Intl.DateTimeFormat; show: ShowCard; onOpen: OpenTarget | undefined }) {
  const { t } = useTranslation('f03');
  const [open, setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (show === null) return;
    setOpen(true);
    summary.current?.scrollIntoView?.({ block: 'start' });
    summary.current?.focus({ preventScroll: true });
  }, [show]);
  const { kind, decision } = card;
  return (
    <li>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} data-approval={card.approvalId}>
        <summary ref={summary}>
          <TimeText at={card.ts} format={fmt} />
          {kind !== null && ` · ${t(`f16:needsYou.kind.${kind}`)}`}
          {decision !== null && ` · ${decision === 'submit' ? t('events.submitted') : t(`f09:decided.${decision}`)}`}
        </summary>
        {open && <DecidedApproval approvalId={card.approvalId} onOpen={onOpen} />}
      </details>
    </li>
  );
}

export function DecidedCards({ cards, fmt, show, onOpen }: { cards: readonly DecidedCardRef[]; fmt: Intl.DateTimeFormat; show: ShowCard; onOpen: OpenTarget | undefined }) {
  const { t } = useTranslation('f03');
  if (cards.length === 0) return null;
  return (
    <section className="ev-cards" aria-label={t('events.cards')}>
      <h3>{t('events.cards')}</h3>
      <ul>
        {cards.map((c) => (
          <CardRow key={c.approvalId} card={c} fmt={fmt} show={show?.approvalId === c.approvalId ? show : null} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}
