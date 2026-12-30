// Các thao tác trên thẻ của kế hoạch (F17 R36; T-17-79): sửa bản nháp, câu báo cho trình đọc màn hình, và chỗ nhận focus khi dòng vừa thao tác
// biến mất (NFR-09). Kéo thả, menu và nút gán nhiều thẻ cùng dùng các hàm ở đây.
import type { Card, SprintPlan } from '@aidev/contracts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { afterIdIn } from '../model.ts';
import { addCards, assignItems, moveItem, removeItems, roomIn, type Assignment } from './plan-model.ts';
import { confirmItem } from './plan-send-model.ts';
import type { PlanState } from './usePlan.ts';

/** Dữ kiện chứ không phải câu chữ, để đổi tiếng là câu báo đổi theo. */
type Notice = { kind: 'added' | 'assigned' | 'removed'; count: number } | { kind: 'confirmed'; id: string } | { kind: 'moved'; id: string; at: number; total: number };

export function usePlanEdits({ plan, edit, locked }: Pick<PlanState, 'plan' | 'edit' | 'locked'>, codeOf: (cardId: string) => string) {
  const { t } = useTranslation('f17');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dragged, setDragged] = useState<Card | string | null>(null);
  /** Phần "Trong kế hoạch". */
  const list = useRef<HTMLElement>(null);
  /** Thẻ nhận focus sau lần vẽ tới; `''` = tiêu đề của danh sách. */
  const refocus = useRef<string | null>(null);
  const latest = useRef(plan);
  useLayoutEffect(() => {
    latest.current = plan;
  });
  useEffect(() => {
    const to = refocus.current;
    if (to === null) return;
    refocus.current = null;
    (list.current?.querySelector<HTMLElement>(`[data-card="${to}"] .bd-more`) ?? list.current?.querySelector<HTMLElement>('h3'))?.focus();
  }, [plan.items]);

  const change = useCallback((next: (p: SprintPlan) => SprintPlan, done: Notice, focus: string | null = null) => {
    refocus.current = focus;
    setNotice(done);
    edit(next);
  }, [edit]);
  /** Giữ nguyên qua các lần vẽ: danh sách Backlog dài không vẽ lại khi gõ tên sprint. */
  const add = useCallback((cards: readonly Card[], beforeId: string | null = null) => {
    if (cards.length > 0 && cards.length <= roomIn(latest.current.items)) change((p) => addCards(p, cards, beforeId), { kind: 'added', count: cards.length });
  }, [change]);
  const move = (id: string, afterId: string | null | undefined) => {
    if (afterId === undefined) return;
    const next = moveItem(plan, id, afterId);
    if (next !== plan) change((p) => moveItem(p, id, afterId), { kind: 'moved', id, at: next.items.findIndex((i) => i.cardId === id) + 1, total: plan.items.length });
  };
  return {
    list,
    /** Đang đưa đi thì thả thẻ không có tác dụng. */
    dragged: locked ? null : dragged,
    notice: notice && (notice.kind === 'confirmed' ? t('changed.confirmed', { card: codeOf(notice.id) }) : notice.kind === 'moved' ? t('plan.moved', { card: codeOf(notice.id), at: notice.at, total: notice.total }) : t(`plan.${notice.kind}`, { count: notice.count })),
    /** Thẻ Backlog đang kéo, hoặc id thẻ trong kế hoạch. */
    drag: setDragged,
    add, move,
    assign: (ids: readonly string[], patch: Assignment) => change((p) => assignItems(p, new Set(ids), patch), { kind: 'assigned', count: ids.length }, ids.length > 1 ? '' : null),
    /** Dùng bản `rev` của thẻ mà người lập vừa đọc (R38). */
    confirm: (id: string, rev: number) => change((p) => confirmItem(p, id, rev), { kind: 'confirmed', id }),
    /** Bỏ một thẻ thì focus sang thẻ bên cạnh, bỏ nhiều thẻ thì về tiêu đề danh sách. */
    remove: (ids: readonly string[]) => {
      const at = plan.items.findIndex((i) => i.cardId === ids[0]);
      const near = ids.length === 1 ? (plan.items[at + 1] ?? plan.items[at - 1])?.cardId : undefined;
      change((p) => removeItems(p, new Set(ids)), { kind: 'removed', count: ids.length }, near ?? '');
    },
    /** Thả lên một dòng thì đứng ngay trước dòng đó; `null` = cuối danh sách. */
    drop: (targetId: string | null) => {
      setDragged(null);
      if (typeof dragged === 'string') {
        if (dragged !== targetId) move(dragged, afterIdIn(plan.items.map((i) => i.cardId), dragged, targetId));
      } else if (dragged) add([dragged], targetId);
    },
  };
}
export type PlanEdits = ReturnType<typeof usePlanEdits>;
