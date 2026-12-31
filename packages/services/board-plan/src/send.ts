// Đưa cả nhóm thẻ sang "Sẵn sàng" và đưa tiếp sau khi dừng (F17 R40, R41). Mọi mã lệnh nằm trong `board_plan` trước khi gửi lệnh đầu.
import { ApiFailure, apiError, BOARD_ERROR_REASONS, type BoardPlan, type PlanSend, type StationCommandInput, type StationCommandName, type StationReply } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { boardFail } from '@aidev/service-station-link';
import { type BatchResult, runBatch } from './batch.ts';
import { type Board, planSend, SPRINT } from './steps.ts';
import type { PlanFull, PlanStore } from './store.ts';
import type { Into, PlanCommand, PlanStep, StoredSend } from './stored.ts';

export type Accepted = Extract<StationReply, { ok: true }>;
export interface SendPort {
  /** Hỏi thẳng trạm. */
  board(projectId: string): Promise<Board>;
  /** Cửa gửi duy nhất tới trạm. */
  send<N extends StationCommandName>(name: N, input: StationCommandInput<N>, commandId: string): Promise<Accepted>;
  /** Có tiến độ mới. */
  changed(projectId: string): void;
  onError(err: unknown): void;
}
type Reason = NonNullable<PlanSend['reason']>;

export const reasonOf = (err: unknown): Reason => BOARD_ERROR_REASONS.find((r) => err instanceof ApiFailure && err.error.reason === r) ?? 'other';

type Sending = PlanFull & { sent: StoredSend };

/** Trạm trả lời lệnh mở sprint. Không có sprint thì chưa thẻ nào đi được. */
function sprintAnswered(now: Sending, result: BatchResult<Accepted>): Sending {
  const { sent } = now;
  if ('error' in result) return { ...now, sent: { ...sent, view: { ...sent.view, state: 'stopped', reason: reasonOf(result.error) } } };
  const sprintId = result.reply.createdId ?? '';
  return { ...now, sent: { ...sent, view: { ...sent.view, sprintId }, into: { sprint: 'open', sprintId } } };
}

function showCard(now: Sending, cardId: string, patch: Partial<PlanSend['items'][number]>): Sending {
  const { view } = now.sent;
  return { ...now, sent: { ...now.sent, view: { ...view, items: view.items.map((i) => (i.cardId === cardId ? { ...i, ...patch } : i)) } } };
}

/** Thẻ đã "Sẵn sàng": ra khỏi kế hoạch, vẫn còn trong lần đưa đi để đếm. */
function cardMoved(now: Sending, cardId: string): Sending {
  const items = now.plan.items.filter((i) => i.cardId !== cardId);
  return showCard({ ...now, rev: now.rev + 1, plan: { ...now.plan, items } }, cardId, { step: 'ready' });
}

/** Thẻ đã có người và cỡ. Ghi ngay số bản do chính mình tạo ra, để "Đưa tiếp" không coi thẻ là "vừa đổi". */
function cardUpdated(now: Sending, cardId: string, rev: number): Sending {
  const { plan, sent } = now;
  const items = plan.items.map((i) => (i.cardId === cardId ? { ...i, rev } : i));
  const planned = sent.planned.map((i) => (i.cardId === cardId ? { ...i, rev, written: true } : i));
  const steps = sent.steps.map((s): PlanStep => {
    if (s.item !== cardId || s.command.name !== 'card.move') return s;
    return { ...s, command: { name: 'card.move', input: { ...s.command.input, expectedRev: rev } } };
  });
  return showCard({ rev: now.rev + 1, plan: { ...plan, items }, sent: { ...sent, planned, steps } }, cardId, { step: 'assigned' });
}

/** Kế hoạch và lần đưa đi sau khi trạm trả lời một lệnh; `left` là các lệnh còn lại. */
function answered(before: Sending, { item, command }: PlanStep, result: BatchResult<Accepted>, left: PlanStep[]): Sending {
  const view: PlanSend = { ...before.sent.view, state: left.length > 0 ? 'sending' : 'finished' };
  const now: Sending = { ...before, sent: { ...before.sent, steps: [...left], view } };
  if (item === SPRINT) return sprintAnswered(now, result);
  if ('error' in result) return showCard(now, item, { step: 'refused', reason: reasonOf(result.error) });
  return command.name === 'card.move' ? cardMoved(now, item) : cardUpdated(now, item, result.reply.card?.rev ?? 0);
}

/** Trả lời thiếu phần cần dùng: như chưa có trả lời, gửi lại được bằng mã cũ. */
function checked(name: PlanCommand['name'], reply: Accepted): Accepted {
  const whole = name === 'card.update' ? reply.card : name === 'card.move' || reply.createdId;
  if (!whole) throw new ApiFailure(apiError('internal', 'Trạm trả lời không đúng', { reason: 'station_reply' }));
  return reply;
}

/** Mở lại app thì lần đang gửi dở thành đang dừng, chờ người dùng bấm "Đưa tiếp". */
export function createPlanSender({ db }: Pick<KernelRouter['services'], 'db'>, store: PlanStore, port: SendPort) {
  let closed = false;
  store.haltAll();

  const full = (projectId: string): Sending | null => {
    const now = store.full(projectId);
    return now?.sent ? { ...now, sent: now.sent } : null;
  };
  function stop(projectId: string, reason: Reason): void {
    const now = full(projectId);
    if (!now) return;
    store.write(projectId, { ...now, sent: { ...now.sent, view: { ...now.sent.view, state: 'stopped', reason } } });
    port.changed(projectId);
  }

  async function run(projectId: string): Promise<void> {
    const out = await runBatch<PlanCommand, Accepted>({
      waiting: () => (closed ? null : (full(projectId)?.sent.steps ?? null)),
      send: async ({ id, command }) => checked(command.name, await port.send(command.name, command.input, id)),
      save(step, result, left) {
        const next = db.tx(() => {
          const now = full(projectId);
          return now && store.write(projectId, answered(now, step, result, left));
        });
        port.changed(projectId);
        return next?.sent?.view.state === 'sending' || left.length === 0;
      },
    });
    if (out.end === 'stopped') stop(projectId, reasonOf(out.error));
  }

  /** Ghi mã của mọi lệnh rồi trả về ngay; việc gửi chạy tiếp ở sau. `into: null` = đưa tiếp. */
  async function start(projectId: string, planRev: number, into: Into | null): Promise<BoardPlan> {
    const check = (): PlanFull => {
      store.editable(projectId, planRev);
      const now = store.full(projectId);
      // Không còn gì để đưa tiếp: cửa sổ này đang xem bản cũ.
      if (!now || (!into && now.sent?.view.state !== 'stopped')) throw boardFail('conflict', into ? 'plan_not_ready' : 'plan_changed');
      return now;
    };
    check();
    const board = await port.board(projectId);
    try {
      db.tx(() => {
        const { plan, sent } = check();
        const to = into ?? sent?.into;
        if (to) store.write(projectId, { rev: planRev, plan, sent: planSend(board, plan, to, sent, into === null) });
      });
    } catch (err) {
      if (!into && reasonOf(err) === 'sprint_already_open') stop(projectId, 'sprint_already_open');
      throw err;
    }
    const shown = store.get(projectId);
    void run(projectId).catch((err: unknown) => {
      port.onError(err);
      if (!closed) stop(projectId, 'other');
    });
    if (!shown) throw boardFail('conflict', 'plan_changed');
    return shown;
  }

  return {
    send: (projectId: string, planRev: number, into: Into) => start(projectId, planRev, into),
    resume: (projectId: string, planRev: number) => start(projectId, planRev, null),
    /** Lệnh đang chờ trả lời coi như chưa biết kết quả. */
    close: (): void => void (closed = true),
  };
}
