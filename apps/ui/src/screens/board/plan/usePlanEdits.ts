// Các thao tác trên thẻ của kế hoạch (F17 R36; T-17-79): sửa bản nháp, câu báo cho trình đọc màn hình, và chỗ nhận focus khi dòng vừa thao tác
// biến mất (NFR-09). Kéo thả, menu và nút gán nhiều thẻ cùng dùng các hàm ở đây.
import { PLAN_MAX, type Card, type SprintPlan } from '@aidev/contracts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { afterIdIn } from '../model.ts';
import { addCards, assignItems, moveItem, removeItems, roomIn, type Assignment } from './plan-model.ts';
import { confirmItem } from './plan-send-model.ts';
import type { PlanState } from './usePlan.ts';

/** Dữ kiện chứ không phải câu chữ, để đổi tiếng là câu báo đổi theo. */
type Notice = { kind: 'added' | 'assigned' | 'removed'; count: number } | { kind: 'confirmed'; id: string } | { kind: 'moved'; id: string; at: number; total: number } | { kind: 'full' };

function useNoticeText(codeOf: (cardId: string) => string) {
  const { t } = useTranslation('f17');
  return (n: Notice | null) => {
    if (n === null) return null;
    if (n.kind === 'full') return t('plan.full', { max: PLAN_MAX });
    if (n.kind === 'confirmed') return t('changed.confirmed', { card: codeOf(n.id) });
    return n.kind === 'moved' ? t('plan.moved', { card: codeOf(n.id), at: n.at, total: n.total }) : t(`plan.${n.kind}`, { count: n.count });
  };
}

export function usePlanEdits({ plan, edit, locked }: Pick<PlanState, 'plan' | 'edit' | 'locked'>, codeOf: (cardId: string) => string) {
  const text = useNoticeText(codeOf);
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
    // `notice` đổi ở mỗi lần thao tác, kể cả khi thao tác không làm danh sách đổi.
  }, [plan.items, notice]);

  const change = useCallback((next: (p: SprintPlan) => SprintPlan, done: Notice, focus: string | null = null) => {
    refocus.current = focus;
    setNotice(done);
    edit(next);
  }, [edit]);
  /** Giữ nguyên qua các lần vẽ: danh sách Backlog dài không vẽ lại khi gõ tên sprint. */
  const add = useCallback((cards: readonly Card[], beforeId: string | null = null) => {
    if (cards.length > roomIn(latest.current.items)) setNotice({ kind: 'full' });
    else if (cards.length > 0) change((p) => addCards(p, cards, beforeId), { kind: 'added', count: cards.length });
  }, [change]);
  const move = (id: string, afterId: string | null | undefined) => {
    if (afterId === undefined) return;
    const next = moveItem(plan, id, afterId);
    if (next !== plan) change((p) => moveItem(p, id, afterId), { kind: 'moved', id, at: next.items.findIndex((i) => i.cardId === id) + 1, total: plan.items.length });
  };
  const assign = (ids: readonly string[], patch: Assignment, focus: string | null) => change((p) => assignItems(p, new Set(ids), patch), { kind: 'assigned', count: ids.length }, focus);
  return {
    list,
    /** Đang đưa đi thì thả thẻ không có tác dụng. */
    dragged: locked ? null : dragged,
    notice: text(notice),
    /** Kéo thẻ vào kế hoạch đã đủ chỗ: câu này phải thấy được, không chỉ được đọc. */
    full: notice?.kind === 'full',
    /** Thẻ Backlog đang kéo, hoặc id thẻ trong kế hoạch. */
    drag: setDragged,
    add, move,
    /** Đặt ngay ở ô của một dòng: ô vẫn còn nên focus ở lại. */
    assignOne: (id: string, patch: Assignment) => assign([id], patch, null),
    /** Đặt cho các thẻ đang chọn: xong thì nút tắt, nên focus về tiêu đề danh sách. */
    assign: (ids: readonly string[], patch: Assignment) => assign(ids, patch, ''),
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
