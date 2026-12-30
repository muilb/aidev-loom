// Đưa cả nhóm thẻ sang "Sẵn sàng" và đưa tiếp sau khi dừng (F17 R40, R41). Mọi mã lệnh nằm trong `board_plan` trước khi gửi lệnh đầu.
import { ApiFailure, apiError, BOARD_ERROR_REASONS, type BoardPlan, type PlanItem, type PlanSend, type StationCommandInput, type StationCommandName, type StationReply } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { boardFail } from '@aidev/service-station-link';
import { type BatchResult, runBatch } from './batch.ts';
import { type Board, planSend, SPRINT } from './steps.ts';
import type { PlanFull, PlanStore } from './store.ts';
import type { Into, PlanCommand, PlanStep, StoredSend } from './stored.ts';

type Accepted = Extract<StationReply, { ok: true }>;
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

const reasonOf = (err: unknown): Reason => BOARD_ERROR_REASONS.find((r) => err instanceof ApiFailure && err.error.reason === r) ?? 'other';

/** Kế hoạch và lần đưa đi sau khi trạm trả lời một lệnh. */
function answered({ rev, plan, sent }: PlanFull & { sent: StoredSend }, { item, command }: PlanStep, result: BatchResult<Accepted>, left: PlanStep[]): PlanFull & { sent: StoredSend } {
  const steps = [...left];
  const view: PlanSend = { ...sent.view, state: left.length > 0 ? 'sending' : 'finished' };
  if (item === SPRINT) {
    // Không có sprint thì chưa thẻ nào đi được.
    if ('error' in result) return { rev, plan, sent: { ...sent, steps, view: { ...sent.view, state: 'stopped', reason: reasonOf(result.error) } } };
    const sprintId = result.reply.createdId ?? '';
    return { rev, plan, sent: { ...sent, steps, view: { ...view, sprintId }, into: { sprint: 'open', sprintId } } };
  }
  const show = (patch: Partial<PlanSend['items'][number]>): PlanSend => ({ ...view, items: view.items.map((i) => (i.cardId === item ? { ...i, ...patch } : i)) });
  if ('error' in result) return { rev, plan, sent: { ...sent, steps, view: show({ step: 'refused', reason: reasonOf(result.error) }) } };
  if (command.name === 'card.move') return { rev: rev + 1, plan: { ...plan, items: plan.items.filter((i) => i.cardId !== item) }, sent: { ...sent, steps, view: show({ step: 'ready' }) } };
  // Số bản do chính mình tạo ra: ghi ngay, để "Đưa tiếp" không coi thẻ là "vừa đổi".
  const expectedRev = result.reply.card?.rev ?? 0;
  const renew = <T extends PlanItem>(items: T[], patch: Partial<T>): T[] => items.map((i) => (i.cardId === item ? { ...i, ...patch, rev: expectedRev } : i));
  return {
    rev: rev + 1, plan: { ...plan, items: renew(plan.items, {}) },
    sent: {
      ...sent, planned: renew(sent.planned, { written: true }), view: show({ step: 'assigned' }),
      steps: steps.map((s) => (s.item === item && s.command.name === 'card.move' ? { ...s, command: { ...s.command, input: { ...s.command.input, expectedRev } } } : s)),
    },
  };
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

  const full = (projectId: string): (PlanFull & { sent: StoredSend }) | null => {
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
