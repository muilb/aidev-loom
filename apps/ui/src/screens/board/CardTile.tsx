// Một thẻ trên bảng (F17 §5): số việc, tiêu đề, cỡ, người phụ trách, tiến độ. Tiêu đề do thành viên khác viết nên hiện như văn
// bản, ký tự vô hình hiện ra. Trạng thái luôn có chữ, không chỉ dựa vào màu (NFR-09).
import type { BoardCard } from '@aidev/contracts';
import type { DragEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { type CardLocal, runningStep } from './card-model.ts';
import type { CardFeedback } from './useCardFeedback.ts';
import { useBlockedText } from './useBlockedText.ts';
import { useSkippedText } from './useSkippedText.ts';

export interface CardTileProps {
  row: BoardCard;
  code: string;
  assignee: string | null;
  /** Người mà thẻ "Chờ review" đang chờ, khi biết chắc. */
  reviewer: string | null;
  local: CardLocal | undefined;
  /** Góp ý trên PR của thẻ; vắng khi PR không do máy này tạo. */
  feedback: CardFeedback | undefined;
  menu: ReactNode;
  /** Đang mở ở khung bên phải. */
  opened: boolean;
  /** Lệnh chuyển thẻ này chưa xong. */
  saving: boolean;
  onOpen(): void;
  /** Vắng = không kéo được (đang mất kết nối). */
  drag?: { onDragStart(e: DragEvent): void; onDragEnd(): void; onDrop(e: DragEvent): void };
}

export function CardTile({ row, code, assignee, reviewer, local, feedback, menu, opened, saving, onOpen, drag }: CardTileProps) {
  const { t } = useTranslation('f17');
  const { card, claim } = row;
  const step = runningStep(row);
  const blockedText = useBlockedText();
  const skipped = useSkippedText(card, local);
  const accept = card.state === 'ready' && card.mode === 'agent' ? local?.accept : undefined;
  const facts = [
    card.size && t('card.size', { size: card.size }),
    card.size === 'L' && t('card.split'),
    assignee === null ? t('card.noAssignee') : t('card.assignee', { name: visibleName(assignee) }),
    accept === 'accepted' && t('card.accepted'),
    step && t('card.step', { step: visibleName(step) }),
    claim?.waitingApproval && t('card.waitingApproval'),
    card.prUrl !== null && 'PR',
    reviewer !== null && t('card.waitingReviewer', { name: visibleName(reviewer) }),
  ].filter(Boolean);
  return (
    <li className="sh-card bd-card" data-card={card.id} draggable={drag !== undefined && !saving} {...drag}>
      <div className="bd-card-head">
        <span className="sh-hint">{saving ? `${code} · ${t('plan.saving')}` : code}</span>
        {menu}
      </div>
      <button type="button" className="bd-card-title" aria-expanded={opened} onClick={onOpen}>
        <bdi>{visibleName(card.title)}</bdi>
      </button>
      <div className="sh-hint">{facts.join(' · ')}</div>
      {card.state === 'review' && feedback !== undefined && feedback.newCount > 0 && <span className="sh-badge" data-tone="warn">{t('f10:line.new', { count: feedback.newCount })}</span>}
      {feedback?.runningSessionId && <span className="sh-badge">{t('f10:line.running')}</span>}
      {accept === 'stale' && <span className="sh-badge" data-tone="warn">{t('card.stale')}</span>}
      {card.blocked && (
        <>
          <span className="sh-badge" data-tone="danger">{t('card.blocked')}</span>
          <div className="sh-hint bd-clamp">{blockedText(card.blocked.reason)}</div>
        </>
      )}
      {skipped !== null && (
        <>
          <span className="sh-badge" data-tone="warn">{t('skipped.badge')}</span>
          <div className="sh-hint bd-clamp">{skipped}</div>
        </>
      )}
      {claim?.lost && <span className="sh-badge" data-tone="warn">{t('card.lost')}</span>}
    </li>
  );
}
