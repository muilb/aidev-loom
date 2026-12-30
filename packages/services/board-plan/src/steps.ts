// Kế hoạch → các lệnh gửi trạm (F17 R40, R41; plan §11.2). Hàm thuần, trừ mã lệnh mới.
import { type BoardSnapshot, type Card, PLAN_MAX, type PlanItem, planItemState, type PlanSend, SprintDraftSchema, type SprintPlan, type StationCommandInput } from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import { boardFail, outgoing } from '@aidev/service-station-link';
import type { Into, PlanCommand, PlanStep, StoredSend } from './stored.ts';

/** Mục của lệnh mở sprint; mục của lệnh trên thẻ là mã thẻ. */
export const SPRINT = 'sprint';

const notReady = () => boardFail('conflict', 'plan_not_ready');
const step = <N extends PlanCommand['name']>(item: string, name: N, input: StationCommandInput<N>): PlanStep => ({ id: newId(), item, command: { name, input: outgoing(name, input).input } as PlanCommand });

/** Rỗng = thêm vào sprint đang mở. Lệnh cũ chưa có kết quả mà nội dung còn nguyên thì dùng lại đúng mã cũ. */
function sprintSteps({ stationId, board }: Board, plan: SprintPlan, into: Into, old: StoredSend | null): PlanStep[] {
  const open = board.sprints.find((s) => s.state === 'open')?.id ?? null;
  if (into.sprint === 'open') {
    if (open !== into.sprintId) throw boardFail('conflict', 'sprint_already_open');
    return [];
  }
  const next = SprintDraftSchema.safeParse(plan.sprint).data;
  if (!next) throw notReady();
  const made = into.close ? step(SPRINT, 'sprint.close', { ...into.close, next }) : step(SPRINT, 'sprint.open', { projectId: stationId, sprint: next });
  const kept = old?.steps.find((s) => s.item === SPRINT && JSON.stringify(s.command) === JSON.stringify(made.command));
  // Có lệnh cũ thì sprint đang mở có thể là do chính lệnh đó: để trạm trả lời.
  if (!kept && open !== (into.close?.sprintId ?? null)) throw boardFail('conflict', 'sprint_already_open');
  return [kept ?? made];
}

function cardSteps(item: PlanItem, card: Card): PlanStep[] {
  const { cardId, rev: expectedRev, assigneeId, size } = item;
  const { title, request, criteria, workflow, mode } = card;
  const update = card.assigneeId === assigneeId && card.size === size ? [] : [step(cardId, 'card.update', { cardId, expectedRev, draft: { title, request, criteria, workflow, mode, assigneeId, size } })];
  // Có lệnh ghi người và cỡ thì `expectedRev` ở đây được thay bằng số bản trạm trả về, trước khi gửi.
  return [...update, step(cardId, 'card.move', { cardId, expectedRev, to: 'ready' })];
}

export interface Board {
  /** Project trên trạm đã ghép. */
  stationId: string;
  /** Vừa đọc từ trạm, không phải bản sao: bản sao có thể chưa có thay đổi do chính lần đưa đi. */
  board: BoardSnapshot;
}
type Row = { view: PlanSend['items'][number]; planned: StoredSend['planned'][number]; steps: PlanStep[] };

/**
 * Lần đưa đi mới, hoặc phần còn lại của `old`. Thẻ còn lệnh cũ chưa có kết quả thì gửi lại đúng lệnh đó mà không so bản: trạm có thể đã
 * làm rồi mất câu trả lời, còn nếu có người khác sửa thì `expectedRev` của lệnh cũ làm trạm từ chối. `resume`: thẻ vừa đổi thì
 * chỉ thẻ đó không đi; lần đầu thì cả loạt không đi (R40).
 */
export function planSend(from: Board, plan: SprintPlan, into: Into, old: StoredSend | null, resume: boolean): StoredSend {
  const cards = new Map(from.board.cards.map(({ card }) => [card.id, card]));
  const members = new Set(from.board.members.map((m) => m.id));

  function row(item: PlanItem): Row {
    const { cardId, rev, assigneeId, size } = item;
    const last = old?.planned.find((p) => p.cardId === cardId && p.rev === rev);
    const shown = last && old?.view.items.find((i) => i.cardId === cardId);
    const planned = { ...item, written: last?.written ?? false };
    const kept = last?.assigneeId === assigneeId && last.size === size ? (old?.steps.filter((s) => s.item === cardId) ?? []) : [];
    if (kept.length > 0 && shown) return { planned, steps: kept, view: { cardId, step: shown.step, before: shown.before } };
    const card = cards.get(cardId);
    const state = planItemState(item, card);
    const before = planned.written && shown ? shown.before : { assigneeId: card?.assigneeId ?? null, size: card?.size ?? null };
    if (!card || state.state !== 'current') {
      if (resume) return { planned, steps: [], view: { cardId, step: 'refused', reason: 'card_changed', before } };
      throw notReady();
    }
    if (state.gaps.length > 0 || assigneeId === null || !members.has(assigneeId)) throw notReady();
    const steps = cardSteps(item, card);
    return { planned, steps, view: { cardId, step: planned.written && steps.length === 1 ? 'assigned' : 'waiting', before } };
  }

  const rows = plan.items.map(row);
  if (!rows.some((r) => r.steps.length > 0)) throw notReady();
  const sprint = sprintSteps(from, plan, into, old);
  const gone = resume ? (old?.view.items.filter((i) => i.step === 'ready') ?? []) : [];
  return {
    // Quá trần thì màn hình không đọc được lần đưa đi: bớt thẻ đã đi từ trước.
    view: { state: 'sending', sprintId: into.sprint === 'open' ? into.sprintId : null, items: [...gone, ...rows.map((r) => r.view)].slice(-PLAN_MAX) },
    into, steps: [...sprint, ...rows.flatMap((r) => r.steps)], planned: rows.map((r) => r.planned),
  };
}
