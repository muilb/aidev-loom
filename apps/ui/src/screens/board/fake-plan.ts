// Bản kế hoạch sprint của engine giả (F17 §4.7, plan §11.2; T-17-79): giữ bản nháp, đưa đi và đưa tiếp. Mã lỗi, thứ tự kiểm và tiến độ đã so
// với engine thật (T-17-81). Không giả: mã riêng của từng lệnh, nên thẻ mà bảng đã đổi đúng như lệnh (mất câu trả lời) thì coi là lệnh đó đã xong.
import { type ApiInput, type BoardPlan, type PlanItem, planItemState, type PlanSend } from '@aidev/contracts';
import { toApiError } from '../../engine/transport.ts';
import type { cardHandlers, createWriter, sprintHandlers } from './fake-commands.ts';
import { fail, ok, type Handlers, type Store } from './fake-store.ts';
import { planRows, toSprintDraft } from './plan/plan-model.ts';
import { settleRows } from './plan/plan-send-model.ts';
import { invalidSprint } from './sprint-model.ts';

type Into = ApiInput<'board.plan.send'>['into'];
type Commands = Pick<ReturnType<typeof cardHandlers>, 'board.card.move'> & ReturnType<typeof sprintHandlers> & Pick<ReturnType<typeof createWriter>, 'write'>;
type SendItem = PlanSend['items'][number];

/** Chưa biết trạm có nhận lệnh không thì dừng cả lần đưa đi; lý do khác chỉ là của riêng một thẻ (R41). */
const STOPS = ['station_offline', 'not_joined', 'station_version', 'cert_changed', 'cert_not_confirmed'];
const reasonOf = (e: unknown) => (toApiError(e).reason ?? 'other') as NonNullable<PlanSend['reason']>;
const waits = ({ step }: SendItem) => step === 'waiting' || step === 'assigned';

interface FakePlans {
  saved: Map<string, BoardPlan>;
  /** Sprint mà lần đưa đi nhắm tới. */
  targets: Map<string, Into>;
  /** Thẻ của lần đưa đi, như lúc gửi. `written`: chính lần đó đã ghi người và cỡ, `rev` là số bản sau đó. */
  planned: Map<string, PlanItem & { written: boolean }>;
  emit(projectId: string): void;
}

/** Một lần đưa đi: mở sprint rồi từng thẻ theo thứ tự, báo sau mỗi câu trả lời của trạm. */
function createSender(s: Store, c: Commands, { saved, targets, planned, emit }: FakePlans, stepMs: number) {
  const patchSend = (projectId: string, patch: Partial<PlanSend>) => {
    const now = saved.get(projectId);
    if (now?.send) saved.set(projectId, { ...now, send: { ...now.send, ...patch } });
    emit(projectId);
  };
  /** Thẻ cuối cùng có kết quả thì cả lần đưa đi xong. */
  const setStep = (projectId: string, cardId: string, step: Pick<SendItem, 'step' | 'reason'>) => {
    const items = (saved.get(projectId)?.send?.items ?? []).map((i) => (i.cardId === cardId ? { cardId, before: i.before, ...step } : i));
    patchSend(projectId, { items, state: items.some(waits) ? 'sending' : 'finished' });
  };
  const openSprint = (projectId: string, { plan }: BoardPlan, into: Into | undefined): void => {
    if (into?.sprint !== 'new') return;
    s.writable();
    const sprint = toSprintDraft(plan.sprint);
    if (into.close) c['board.sprint.close']({ projectId, ...into.close, next: sprint });
    else c['board.sprint.open']({ projectId, sprint });
    const sprintId = s.boardOf(projectId).sprints.find((x) => x.state === 'open')?.id ?? fail('sprint_already_open');
    targets.set(projectId, { sprint: 'open', sprintId });
    patchSend(projectId, { sprintId });
  };
  const sendCard = (projectId: string, cardId: string) => {
    s.writable();
    const now = saved.get(projectId) as BoardPlan;
    const item = now.plan.items.find((i) => i.cardId === cardId);
    if (!item) return;
    const { card } = s.cardOf(projectId, cardId);
    // Trạm trả lại đúng kết quả lần trước của lệnh đã làm.
    const answered = settleRows(planRows(now.plan.items, s.boardOf(projectId).cards), now.send && { ...now.send, state: 'stopped' }).some((r) => r.unanswered && r.item.cardId === cardId);
    let rev = answered ? card.rev : item.rev;
    if (card.assigneeId !== item.assigneeId || card.size !== item.size) {
      rev = c.write(projectId, cardId, rev, 'card.update', { assigneeId: item.assigneeId, size: item.size }).card.rev;
      planned.set(cardId, { ...item, rev, written: true });
      saved.set(projectId, { ...now, rev: now.rev + 1, plan: { ...now.plan, items: now.plan.items.map((i) => (i.cardId === cardId ? { ...i, rev } : i)) } });
      setStep(projectId, cardId, { step: 'assigned' });
    }
    if (!answered || card.state !== 'ready') c['board.card.move']({ projectId, cardId, expectedRev: rev, to: 'ready' });
    const ready = s.boardOf(projectId).cards.map((x) => x.card).filter((x) => x.state === 'ready' && x.id !== cardId);
    s.cardOf(projectId, cardId).card.position = Math.max(0, ...ready.map((x) => x.position)) + 1;
    const after = saved.get(projectId) as BoardPlan;
    saved.set(projectId, { ...after, rev: after.rev + 1, plan: { ...after.plan, items: after.plan.items.filter((i) => i.cardId !== cardId) } });
    setStep(projectId, cardId, { step: 'ready' });
  };
  return async (projectId: string) => {
    try {
      openSprint(projectId, saved.get(projectId) as BoardPlan, targets.get(projectId));
      for (const { cardId } of saved.get(projectId)?.send?.items.filter(waits) ?? []) {
        await new Promise((r) => setTimeout(r, stepMs));
        try {
          sendCard(projectId, cardId);
        } catch (e) {
          if (STOPS.includes(reasonOf(e))) throw e;
          setStep(projectId, cardId, { step: 'refused', reason: reasonOf(e) });
        }
      }
    } catch (e) {
      patchSend(projectId, { state: 'stopped', reason: reasonOf(e) });
    }
  };
}

/** Các dòng của lần đưa đi mới hoặc đưa tiếp, theo đúng thứ tự kiểm của engine: thẻ trước, sprint sau. */
function sendRows(s: Store, projectId: string, { plan, send: last }: BoardPlan, planned: FakePlans['planned'], resume: boolean): SendItem[] {
  const { cards, members } = s.boardOf(projectId);
  const rows = plan.items.map((item): SendItem => {
    const { cardId, rev, assigneeId, size } = item;
    const card = cards.find((x) => x.card.id === cardId)?.card;
    const old = planned.get(cardId);
    const mine = old?.rev === rev ? old : undefined;
    const shown = mine && last?.items.find((i) => i.cardId === cardId);
    // Lệnh cũ chưa có kết quả thì gửi lại, không so bản: trạm tự trả lời.
    if (shown && waits(shown) && mine.assigneeId === assigneeId && mine.size === size) return { cardId, step: shown.step, before: shown.before };
    const state = planItemState(item, card);
    const before = mine?.written && shown ? shown.before : { assigneeId: card?.assigneeId ?? null, size: card?.size ?? null };
    if (!card || state.state !== 'current') return resume ? { cardId, step: 'refused', reason: 'card_changed', before } : fail('plan_not_ready');
    if (state.gaps.length > 0 || !members.some((m) => m.id === assigneeId)) fail('plan_not_ready');
    return { cardId, step: mine?.written && card.assigneeId === assigneeId && card.size === size ? 'assigned' : 'waiting', before };
  });
  return rows.some(waits) ? rows : fail('plan_not_ready');
}

/** `stepMs`: chờ trước mỗi thẻ, để màn hình có tiến độ mà xem. */
export function planHandlers(s: Store, c: Commands, emit: FakePlans['emit'], stepMs: number) {
  const saved: FakePlans['saved'] = new Map();
  const targets: FakePlans['targets'] = new Map();
  const planned: FakePlans['planned'] = new Map();
  /** Số bản của kế hoạch đã bỏ: bản soạn lại không trùng số với bản cũ. */
  const dropped = new Map<string, number>();
  const run = createSender(s, c, { saved, targets, planned, emit }, stepMs);
  const put = (projectId: string, next: BoardPlan) => (saved.set(projectId, next), next);
  /** Bản đang lưu, sau khi so số bản màn hình đã đọc. */
  const at = (projectId: string, planRev: number) => {
    const now = saved.get(projectId);
    if (now?.send?.state === 'sending') fail('plan_sending');
    if ((now?.rev ?? 0) !== planRev) fail('plan_changed');
    return now;
  };
  /** Sprint nhắm tới phải khớp với sprint đang mở. */
  const checkSprint = (projectId: string, { plan }: BoardPlan, into: Into) => {
    const open = s.boardOf(projectId).sprints.find((x) => x.state === 'open')?.id ?? null;
    if (into.sprint === 'new' && invalidSprint(toSprintDraft(plan.sprint)).size > 0) fail('plan_not_ready');
    if (open !== (into.sprint === 'open' ? into.sprintId : (into.close?.sprintId ?? null))) fail('sprint_already_open');
  };
  /** Ghi danh sách thẻ sẽ đưa rồi trả lời ngay; việc gửi chạy sau. */
  const start = (projectId: string, now: BoardPlan, into: Into, resume: boolean): BoardPlan => {
    s.boardOf(projectId);
    s.writable();
    const rows = sendRows(s, projectId, now, planned, resume);
    checkSprint(projectId, now, into);
    const old = new Map(planned);
    planned.clear();
    for (const i of now.plan.items) planned.set(i.cardId, { ...i, written: old.get(i.cardId)?.rev === i.rev && old.get(i.cardId)?.written === true });
    targets.set(projectId, into);
    const gone = resume ? (now.send?.items.filter((i) => i.step === 'ready') ?? []) : [];
    const sending = put(projectId, { ...now, send: { state: 'sending', sprintId: into.sprint === 'open' ? into.sprintId : null, items: [...gone, ...rows] } });
    setTimeout(() => void run(projectId), 0);
    return sending;
  };
  // Như engine: nối lại mà còn lệnh chưa có kết quả thì người lập phải xem lại, tới khi bấm "Đưa tiếp".
  s.rejoined.push(() => {
    for (const [projectId, now] of saved) {
      if (now.send?.state !== 'stopped' || !now.send.items.some(waits)) continue;
      saved.set(projectId, { ...now, send: { ...now.send, reason: 'not_joined' } });
      emit(projectId);
    }
  });
  return {
    'board.plan.get': ({ projectId }) => ({ current: saved.get(projectId) ?? null }),
    'board.plan.save': ({ projectId, planRev, plan }) => {
      s.boardOf(projectId);
      const now = at(projectId, planRev);
      return put(projectId, { rev: (now?.rev ?? dropped.get(projectId) ?? 0) + 1, plan, send: now?.send ?? null });
    },
    'board.plan.discard': ({ projectId, planRev }) => {
      const now = at(projectId, planRev);
      if (now) dropped.set(projectId, now.rev + 1);
      saved.delete(projectId);
      return ok;
    },
    'board.plan.send': ({ projectId, planRev, into }) => start(projectId, at(projectId, planRev) ?? fail('plan_not_ready'), into, false),
    'board.plan.resume': ({ projectId, planRev }) => {
      const now = at(projectId, planRev);
      const into = targets.get(projectId);
      if (now?.send?.state !== 'stopped' || !into) return fail('plan_changed');
      try {
        return start(projectId, now, into, true);
      } catch (e) {
        if (reasonOf(e) === 'sprint_already_open') {
          put(projectId, { ...now, send: { ...now.send, reason: 'sprint_already_open' } });
          emit(projectId);
        }
        throw e;
      }
    },
  } satisfies Partial<Handlers>;
}
