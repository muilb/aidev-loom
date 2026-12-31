// Tạo nhiều thẻ từ danh sách nháp (F17 R45; plan §12.2). Mã của mọi lệnh nằm trong nhật ký trước khi gửi lệnh đầu; bị từ chối một thẻ thì dừng.
import { createHash } from 'node:crypto';
import {
  ApiFailure, type ApiInput, apiError, type BoardSnapshot, draftCodeInput, type DraftSend, type DraftSource, hashAsUlid, redactDraft, sameTitleFinder, STATION_LIMITS,
  type StationCommandInput,
} from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { type Accepted, type BatchStep, reasonOf, runBatch, type SendPort } from '@aidev/service-board-plan';
import { boardFail, outgoing } from '@aidev/service-station-link';
import { type DraftHistory, draftSourceKey, readDraftHistory, type Unsure } from './history.ts';

type Input = ApiInput<'board.drafts.create'>;
type DraftItem = Omit<Input['cards'][number], 'allowSameTitle'> & { allowSameTitle?: boolean | undefined };
type Create = StationCommandInput<'card.create'>;
type Step = BatchStep<Create>;
export interface DraftPort extends Pick<SendPort, 'board' | 'send' | 'onError'> {
  changed(projectId: string, source: DraftSource): void;
}

/** Thẻ dừng lại để hỏi: trùng với thẻ trên bảng, hoặc với thẻ nháp đứng trước trong cùng danh sách. */
interface Ask { index: number; cards: string[]; drafts: number[] }
interface Run {
  sending: boolean;
  reason?: DraftSend['reason'];
  steps: Step[];
  /** Các thẻ của lần bấm gần nhất. */
  asked: number[];
  ask: Ask | null;
}
/** Phần chỉ biết khi app còn mở. */
interface Live extends Run {
  /** Mã trạm đã từ chối: trạm nhớ cả lời từ chối, nên lần sau phải dùng mã khác. */
  refused: Set<string>;
  /** Thẻ gửi dở không gửi lại được đã được hỏi trùng tiêu đề, nên lần bấm sau người dùng quyết được. */
  shown: Set<string>;
}

const codeOf = (source: DraftSource, { index, draft }: DraftItem, nth: number): string =>
  hashAsUlid(createHash('sha256').update(`${draftCodeInput(source, index, draft)}${nth === 0 ? '' : ` ${nth}`}`).digest('hex'));

/** Mã đầu tiên của thẻ này mà trạm chưa từ chối. */
function freshCode(source: DraftSource, item: DraftItem, refused: ReadonlySet<string>): string {
  for (let nth = 0; ; nth++) {
    const code = codeOf(source, item, nth);
    if (!refused.has(code)) return code;
  }
}

/** Đúng nội dung cũ thì gửi lại được bằng mã cũ. Trần 20: một thẻ không bị từ chối nhiều lần hơn thế mà nội dung còn nguyên. */
const resendable = (source: DraftSource, item: DraftItem, u: Unsure | undefined): u is Unsure =>
  u !== undefined && !u.forgotten && Array.from({ length: 20 }, (_, nth) => codeOf(source, item, nth)).includes(u.code);

interface Plan { steps: Step[]; ask: Ask | null }

/**
 * Các lệnh sẽ gửi, dừng trước thẻ trùng tiêu đề đầu tiên. Thẻ gửi dở đi trước bằng đúng mã cũ và không so tiêu đề: so thì thấy chính nó. Không
 * gửi lại được thì so, kể cả khi người dùng đã chọn "vẫn tạo" từ trước, vì thẻ trùng có thể là chính thẻ đó.
 */
function planDrafts(from: Awaited<ReturnType<DraftPort['board']>>, source: DraftSource, todo: readonly DraftItem[], { unsure }: DraftHistory, live: Live): Plan {
  const { stationId, board } = from;
  const lost = (c: DraftItem): Unsure | undefined => ((u) => (u && !live.refused.has(u.code) ? u : undefined))(unsure.get(c.index));
  const again = todo.filter((c) => resendable(source, c, lost(c)));
  if (board.cards.length + todo.length - again.length > STATION_LIMITS.cards) throw boardFail('conflict', 'limit_reached');
  const onBoard = sameTitleFinder(board.cards.map((c) => c.card));
  const steps: Step[] = [];
  const before: { title: string; state: BoardSnapshot['cards'][number]['card']['state']; index: number }[] = [];
  for (const c of [...again, ...todo.filter((t) => !again.includes(t))]) {
    const u = lost(c);
    const isAgain = again.includes(c);
    const same = isAgain ? [] : onBoard(c.draft.title);
    const drafts = isAgain ? [] : sameTitleFinder(before)(c.draft.title);
    if (same.length + drafts.length > 0 && !(c.allowSameTitle && (!u || live.shown.has(u.code)))) {
      if (u) live.shown.add(u.code);
      return { steps, ask: { index: c.index, cards: same.map((s) => s.id), drafts: drafts.map((d) => d.index) } };
    }
    const command = outgoing('card.create', { projectId: stationId, draft: c.draft }).input as Create;
    steps.push({ id: isAgain && u ? u.code : freshCode(source, c, live.refused), item: String(c.index), command });
    before.push({ title: c.draft.title, state: 'backlog', index: c.index });
  }
  return { steps, ask: null };
}

function viewOf(h: DraftHistory, live: Live | undefined): DraftSend | null {
  const asked = live?.reason === 'draft_same_title' ? live.ask : null;
  const items = [...new Set([...h.created.keys(), ...h.unsure.keys(), ...(live?.asked ?? h.last)])].sort((a, b) => a - b).map((index): DraftSend['items'][number] => {
    const made = h.created.get(index);
    if (made) return { index, step: 'created', ...made };
    const u = h.unsure.get(index);
    const step = u && !live?.refused.has(u.code) && !live?.shown.has(u.code) ? 'sent' : 'waiting';
    const same = asked?.index === index ? [...new Set([...asked.cards, ...asked.drafts.flatMap((d) => h.created.get(d)?.cardId ?? [])])] : [];
    return { index, step, ...(same.length > 0 && { same }) };
  });
  if (items.length === 0) return null;
  if (live?.sending) return { state: 'sending', items };
  if (items.every((i) => i.step === 'created')) return { state: 'finished', items };
  return { state: 'stopped', ...(live?.reason && { reason: live.reason }), items };
}

/** Trả lời thiếu phần cần dùng: như chưa có trả lời, gửi lại được bằng mã cũ. */
function madeCard({ card }: Accepted): { cardId: string; number: number } {
  if (!card) throw new ApiFailure(apiError('internal', 'Trạm trả lời không đúng', { reason: 'station_reply' }));
  return { cardId: card.id, number: card.number };
}

/** Lần chạy bước thuộc đúng cuộc chat, và cuộc chat thuộc đúng project. */
const fromProject = (db: KernelRouter['services']['db'], projectId: string, { sessionId, stepRunId }: Extract<DraftSource, { kind: 'chat' }>): boolean =>
  db.prepare('SELECT 1 FROM step_runs r JOIN sessions s ON s.id = r.session_id WHERE r.id = ? AND s.id = ? AND s.project_id = ?').get(stepRunId, sessionId, projectId) !== undefined;

export function createDraftSender(services: Pick<KernelRouter['services'], 'db' | 'events' | 'now'>, port: DraftPort) {
  const lives = new Map<string, Live>();
  let closed = false;
  const keyOf = (projectId: string, source: DraftSource): string => `${projectId} ${draftSourceKey(source)}`;
  const view = (projectId: string, source: DraftSource): DraftSend | null => viewOf(readDraftHistory(services, projectId, source), lives.get(keyOf(projectId, source)));
  const sessionOf = (source: DraftSource) => (source.kind === 'chat' ? { sessionId: source.sessionId } : {});

  async function run(projectId: string, source: DraftSource, live: Live): Promise<void> {
    const changed = (): void => port.changed(projectId, source);
    const halt = (reason: DraftSend['reason']): void => (Object.assign(live, { sending: false, reason, steps: [] }), changed());
    const out = await runBatch<Create, ReturnType<typeof madeCard>>({
      waiting: () => (closed ? null : live.steps),
      send: async ({ id, command }) => madeCard(await port.send('card.create', command, id)),
      save({ id, item }, result, left) {
        if ('error' in result) return live.refused.add(id), halt(reasonOf(result.error)), false;
        const payload = { projectId, ...result.reply, source, index: Number(item), commandId: id };
        services.events.transact((emit) => emit({ type: 'board_draft_created', actor: 'user', ...sessionOf(source), payload }));
        live.steps = left;
        if (left.length > 0) changed();
        return true;
      },
    });
    if (out.end === 'stopped') halt(reasonOf(out.error));
    else if (out.end === 'finished') halt(live.ask ? 'draft_same_title' : undefined);
  }

  async function create({ projectId, source, cards }: Pick<Input, 'projectId' | 'source'> & { cards: readonly DraftItem[] }): Promise<DraftSend> {
    const live: Live = lives.get(keyOf(projectId, source)) ?? { sending: false, steps: [], asked: [], ask: null, refused: new Set(), shown: new Set() };
    if (source.kind === 'chat' && !fromProject(services.db, projectId, source)) {
      throw new ApiFailure(apiError('not_found', 'Không có cuộc chat này trong project'));
    }
    const left = () => {
      if (live.sending) throw boardFail('conflict', 'drafts_sending');
      const history = readDraftHistory(services, projectId, source);
      return { history, todo: cards.filter((c) => !history.created.has(c.index)).map((c) => ({ ...c, draft: redactDraft(c.draft) })) };
    };
    const shown = (): DraftSend => view(projectId, source) ?? { state: 'finished', items: [] };
    // Mọi thẻ đã tạo từ lần trước thì không cần hỏi trạm.
    if (left().todo.length === 0) return shown();
    const board = await port.board(projectId);
    // Trong lúc chờ trạm, một lần bấm khác có thể đã chạy.
    const { history, todo } = left();
    if (todo.length === 0) return shown();
    const { steps, ask } = planDrafts(board, source, todo, history, live);
    if (steps.length > 0) {
      const payload = { projectId, source, items: steps.map((s): [number, string] => [Number(s.item), s.id]) };
      services.events.transact((emit) => emit({ type: 'board_drafts_sent', actor: 'user', ...sessionOf(source), payload }));
    }
    lives.set(keyOf(projectId, source), Object.assign(live, { sending: steps.length > 0, steps, ask, asked: todo.map((c) => c.index), reason: steps.length > 0 ? undefined : 'draft_same_title' }));
    port.changed(projectId, source);
    if (steps.length > 0) {
      void run(projectId, source, live).catch((err: unknown) => {
        port.onError(err);
        if (closed) return;
        Object.assign(live, { sending: false, reason: 'other', steps: [] });
        port.changed(projectId, source);
      });
    }
    return shown();
  }

  return {
    create,
    /** `null` = chưa tạo lần nào. */
    get: view,
    /** Lệnh đang chờ trả lời coi như chưa biết kết quả. */
    close: (): void => void (closed = true),
  };
}
