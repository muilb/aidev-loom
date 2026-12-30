// Bản kế hoạch sprint của engine giả (F17 §4.7, plan §11.2; T-17-79): giữ bản nháp, đưa đi và đưa tiếp. Không giả: mã riêng của từng lệnh,
// vì trạm giả không bao giờ làm một lệnh hai lần.
import type { ApiInput, BoardPlan, PlanSend } from '@aidev/contracts';
import { toApiError } from '../../engine/transport.ts';
import type { cardHandlers, createWriter, sprintHandlers } from './fake-commands.ts';
import { fail, ok, type Handlers, type Store } from './fake-store.ts';
import { planRows, toSprintDraft } from './plan/plan-model.ts';
import { canSendPlan } from './plan/plan-ready.ts';

type Into = ApiInput<'board.plan.send'>['into'];
type Commands = Pick<ReturnType<typeof cardHandlers>, 'board.card.move'> & ReturnType<typeof sprintHandlers> & Pick<ReturnType<typeof createWriter>, 'write'>;

/** Mất kết nối thì dừng cả lần đưa đi; lý do khác chỉ là của riêng một thẻ (R41). */
const STOPS = ['station_offline', 'not_joined', 'station_version'];
const reasonOf = (e: unknown) => (toApiError(e).reason ?? 'other') as NonNullable<PlanSend['reason']>;

interface FakePlans {
  saved: Map<string, BoardPlan>;
  /** Sprint mà lần đưa đi nhắm tới. */
  targets: Map<string, Into>;
  emit(projectId: string): void;
}

/** Một lần đưa đi: mở sprint rồi từng thẻ theo thứ tự, báo sau mỗi bước. */
function createSender(s: Store, c: Commands, { saved, targets, emit }: FakePlans, stepMs: number) {
  const patchSend = (projectId: string, patch: Partial<PlanSend>) => {
    const now = saved.get(projectId);
    if (now?.send) saved.set(projectId, { ...now, send: { ...now.send, ...patch } });
    emit(projectId);
  };
  const setStep = (projectId: string, cardId: string, step: Pick<PlanSend['items'][number], 'step' | 'reason'>) =>
    patchSend(projectId, { items: (saved.get(projectId)?.send?.items ?? []).map((i) => (i.cardId === cardId ? { cardId, before: i.before, ...step } : i)) });

  const openSprint = (projectId: string, { plan, send }: BoardPlan): string => {
    s.writable();
    const open = () => s.boardOf(projectId).sprints.find((x) => x.state === 'open')?.id ?? null;
    const into = targets.get(projectId);
    const wanted = send?.sprintId ?? (into?.sprint === 'open' ? into.sprintId : null);
    if (wanted === null) {
      const sprint = toSprintDraft(plan.sprint);
      if (into?.sprint === 'new' && into.close) c['board.sprint.close']({ projectId, ...into.close, next: sprint });
      else c['board.sprint.open']({ projectId, sprint });
    }
    const id = open();
    return id === null || (wanted !== null && id !== wanted) ? fail('sprint_already_open') : id;
  };
  const sendCard = (projectId: string, cardId: string) => {
    s.writable();
    const now = saved.get(projectId) as BoardPlan;
    const item = now.plan.items.find((i) => i.cardId === cardId);
    if (!item) return;
    const { card } = s.cardOf(projectId, cardId);
    let { rev } = item;
    if (card.assigneeId !== item.assigneeId || card.size !== item.size) {
      rev = c.write(projectId, cardId, rev, 'card.update', { assigneeId: item.assigneeId, size: item.size }).card.rev;
      saved.set(projectId, { ...now, plan: { ...now.plan, items: now.plan.items.map((i) => (i.cardId === cardId ? { ...i, rev } : i)) } });
      setStep(projectId, cardId, { step: 'assigned' });
    }
    c['board.card.move']({ projectId, cardId, expectedRev: rev, to: 'ready' });
    const ready = s.boardOf(projectId).cards.map((x) => x.card).filter((x) => x.state === 'ready' && x.id !== cardId);
    s.cardOf(projectId, cardId).card.position = Math.max(0, ...ready.map((x) => x.position)) + 1;
    const after = saved.get(projectId) as BoardPlan;
    saved.set(projectId, { ...after, rev: after.rev + 1, plan: { ...after.plan, items: after.plan.items.filter((i) => i.cardId !== cardId) } });
    setStep(projectId, cardId, { step: 'ready' });
  };
  return async (projectId: string) => {
    try {
      patchSend(projectId, { sprintId: openSprint(projectId, saved.get(projectId) as BoardPlan) });
      for (const { cardId, step } of saved.get(projectId)?.send?.items ?? []) {
        if (step === 'ready') continue;
        await new Promise((r) => setTimeout(r, stepMs));
        try {
          sendCard(projectId, cardId);
        } catch (e) {
          if (STOPS.includes(reasonOf(e))) throw e;
          setStep(projectId, cardId, { step: 'refused', reason: reasonOf(e) });
        }
      }
      patchSend(projectId, { state: 'finished' });
    } catch (e) {
      patchSend(projectId, { state: 'stopped', reason: reasonOf(e) });
    }
  };
}

/** `stepMs`: chờ trước mỗi thẻ, để màn hình có tiến độ mà xem. */
export function planHandlers(s: Store, c: Commands, emit: FakePlans['emit'], stepMs: number) {
  const saved: FakePlans['saved'] = new Map();
  const targets: FakePlans['targets'] = new Map();
  const run = createSender(s, c, { saved, targets, emit }, stepMs);
  const put = (projectId: string, next: BoardPlan) => (saved.set(projectId, next), next);
  /** Bản đang lưu, sau khi so số bản màn hình đã đọc. */
  const at = (projectId: string, planRev: number) => {
    s.boardOf(projectId);
    const now = saved.get(projectId);
    if (now?.send?.state === 'sending') fail('plan_sending');
    if ((now?.rev ?? 0) !== planRev) fail('plan_changed');
    return now;
  };
  /** Ghi danh sách thẻ sẽ đưa rồi trả lời ngay; việc gửi chạy sau. */
  const start = (projectId: string, now: BoardPlan | undefined, before: PlanSend | null): BoardPlan => {
    if (!now || !canSendPlan(now.plan, planRows(now.plan.items, s.boardOf(projectId).cards))) return fail('plan_not_ready');
    const old = new Map(before?.items.map((i) => [i.cardId, i]));
    const items = now.plan.items.map(({ cardId }): PlanSend['items'][number] => {
      const { assigneeId, size } = s.cardOf(projectId, cardId).card;
      return { cardId, step: old.get(cardId)?.step === 'assigned' ? 'assigned' : 'waiting', before: old.get(cardId)?.before ?? { assigneeId, size } };
    });
    const sending = put(projectId, { ...now, send: { state: 'sending', sprintId: before?.sprintId ?? null, items: [...(before?.items.filter((i) => i.step === 'ready') ?? []), ...items] } });
    setTimeout(() => void run(projectId), 0);
    return sending;
  };
  return {
    'board.plan.get': ({ projectId }) => ({ current: saved.get(projectId) ?? null }),
    'board.plan.save': ({ projectId, planRev, plan }) => put(projectId, { rev: planRev + 1, plan, send: at(projectId, planRev)?.send ?? null }),
    'board.plan.discard': ({ projectId, planRev }) => (at(projectId, planRev), saved.delete(projectId), ok),
    'board.plan.send': ({ projectId, planRev, into }) => {
      const now = at(projectId, planRev);
      s.writable();
      targets.set(projectId, into);
      return start(projectId, now, null);
    },
    'board.plan.resume': ({ projectId, planRev }) => {
      const now = at(projectId, planRev);
      s.writable();
      return now?.send?.state === 'stopped' ? start(projectId, now, now.send) : fail('plan_not_ready');
    },
  } satisfies Partial<Handlers>;
}
