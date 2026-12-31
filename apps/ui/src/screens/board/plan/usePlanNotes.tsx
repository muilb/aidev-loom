// Các hộp hỏi mở từ một dòng của kế hoạch (F17 R38, R41; T-17-80): xem bản mới của thẻ vừa đổi, bỏ ra thẻ mới đi được nửa chừng.
import type { BoardSnapshot, Card, PlanItem } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { ChangedCardDialog } from './ChangedCardDialog.tsx';
import type { PlanRowData } from './plan-model.ts';
import { halfSent } from './plan-send-model.ts';
import { RemoveSentDialog } from './RemoveSentDialog.tsx';
import type { PlanState } from './usePlan.ts';
import type { PlanEdits } from './usePlanEdits.ts';

export interface PlanNotesProps {
  projectId: string;
  send: PlanState['send'];
  rows: readonly PlanRowData[];
  edits: PlanEdits;
  members: BoardSnapshot['members'];
  offline: boolean;
  codeOf(cardId: string): string;
}

type Asking = { kind: 'changed'; card: Card; seen: Card | undefined; item: PlanItem } | { kind: 'remove'; ids: readonly string[] };

/** Bản thẻ người lập đã xem, để nói thẻ đổi gì. Kế hoạch chỉ lưu số bản nên chỉ có từ lúc màn này mở. */
function useSeenCards(rows: readonly PlanRowData[]) {
  const seen = useRef(new Map<string, Card>());
  useEffect(() => {
    for (const { item, card } of rows) if (card?.rev === item.rev) seen.current.set(card.id, card);
  }, [rows]);
  return (item: PlanItem) => {
    const card = seen.current.get(item.cardId);
    return card?.rev === item.rev ? card : undefined;
  };
}

export function usePlanNotes({ projectId, send, rows, edits, members, offline, codeOf }: PlanNotesProps) {
  const seenOf = useSeenCards(rows);
  const [asking, setAsking] = useState<Asking | null>(null);
  const half = halfSent(rows, send);
  const close = () => setAsking(null);
  /** Thẻ còn trong kế hoạch thì focus về đúng dòng; bỏ ra rồi thì `edits` đã đặt focus. */
  const returnTo = (cardId: string | undefined) => () => {
    const row = edits.list.current?.querySelector<HTMLElement>(`[data-card="${cardId}"] .bd-more`);
    if (row) row.focus();
    else if (document.activeElement === document.body) edits.list.current?.querySelector<HTMLElement>('h3')?.focus();
  };
  const dialog = asking?.kind === 'changed' ? (
    <ChangedCardDialog
      code={codeOf(asking.card.id)}
      {...asking}
      members={members}
      onConfirm={() => (edits.confirm(asking.card.id, asking.card.rev), close())}
      onClose={close}
      onReturnFocus={returnTo(asking.card.id)}
    />
  ) : asking?.kind === 'remove' ? (
    <RemoveSentDialog
      projectId={projectId}
      count={asking.ids.length}
      cards={asking.ids.flatMap((id) => half.get(id) ?? [])}
      codeOf={codeOf}
      members={members}
      offline={offline}
      onRemove={() => (close(), edits.remove(asking.ids))}
      onClose={close}
      onReturnFocus={returnTo(asking.ids[0])}
    />
  ) : null;
  return {
    dialog,
    /** Các thẻ đã có người và cỡ mới mà chưa đi. */
    half,
    view: (cardId: string) => {
      const { card, item } = rows.find((r) => r.item.cardId === cardId) ?? {};
      if (card && item) setAsking({ kind: 'changed', card, seen: seenOf(item), item });
    },
    remove: (ids: readonly string[]) => (ids.some((id) => half.has(id)) ? setAsking({ kind: 'remove', ids }) : edits.remove(ids)),
  };
}
export type PlanNotes = ReturnType<typeof usePlanNotes>;
