// Nhận việc trước khi agent chạy (F17 R10, R11; INV-22): lưu mã băm của đúng nội dung và bản workflow người dùng đã thấy. Một trong
// các thứ đó đổi thì lần nhận mất hiệu lực. Lần nhận chỉ nằm trên máy này, trạm không biết.
import { createHash } from 'node:crypto';
import {
  ACCEPT_MAX, type ApiInput, type ApiOutput, type BoardCard, type BoardSnapshot, type Card, cardAgentRequest, cardHashInput, type ExpectedWorkflow, readyGaps, canChoose, type PrContinues,
} from '@aidev/contracts';
import { linkedStation } from './edits.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps, BoardServices, PlacedPr, WorkflowVersion } from './ports.ts';
import { blockOf, type Chosen, continuesOf, previousSession, reworkPr, stillChosen } from './rework.ts';

type PreviewItem = ApiOutput<'board.acceptPreview'>['items'][number];
/** Lần nhận còn đúng của một thẻ; `blocked`: vì sao workflow chưa chạy được trên máy này. */
export interface AcceptedWork {
  workflow: ExpectedWorkflow;
  fromBase: boolean;
  /** Lần sửa: session mà session mới tách ra (R23). */
  forkFrom: string | null;
  /** Có = đẩy tiếp vào PR đang review (F10 R8b). */
  continues: PrContinues | null;
  blocked: WorkflowVersion['blocked'];
  params: WorkflowVersion['params'];
  agentReady: boolean;
  /** Chưa bắt đầu được vì PR (R23, R23c). */
  prBlock: ReturnType<typeof blockOf>;
}
export type AcceptState = Pick<ApiOutput<'board.get'>['local'][number], 'accept' | 'prChanged' | 'placeMissing'>;
interface AcceptRow extends Chosen {
  contentHash: string;
  source: ExpectedWorkflow['source'];
  hash: string;
  mode: 'normal' | 'from_base';
}

const contentHash = (card: Card): string => createHash('sha256').update(cardHashInput(card), 'utf8').digest('hex');
const sameWorkflow = (a: ExpectedWorkflow | null, b: { source: string; hash: string }): boolean => a !== null && a.source === b.source && a.hash === b.hash;

/** Lần chạy tới của một thẻ sẽ bắt đầu từ đâu và chạy bản workflow nào. */
interface Plan extends WorkflowVersion {
  /** Session trước mà lần sửa tách ra (R23). */
  forkFrom: string | null;
  /** Lần sửa không tách được trên máy này: chỉ làm lại từ branch base, sau khi người dùng đồng ý (R23b). */
  fromBase: boolean;
  /** Chỉ có khi `fromBase`. */
  fromBaseReason?: NonNullable<PreviewItem['fromBaseReason']>;
  /** PR mà lần sửa nối tiếp; `null` khi không tách từ session trước. */
  pr: PlacedPr | null;
}

/** Thẻ không có trong lần tra thì `undefined`. */
type Plans = (card: Card) => Plan | undefined;

async function planOf(deps: BoardDeps, projectId: string, card: Card, previous: string | null, why: Plan['fromBaseReason'] = 'no_session'): Promise<Plan> {
  const flow = await deps.workflow(projectId, card.workflow, previous, card.size);
  if (flow === 'fork_lost') return planOf(deps, projectId, card, null, 'commit_lost');
  const fromBase = card.rework.length > 0 && previous === null;
  const pr = previous === null ? null : await reworkPr(deps.pr, previous, card);
  return { ...flow, forkFrom: previous, pr, fromBase, ...(fromBase && { fromBaseReason: why }) };
}

/** Một dòng ở màn nhận việc. */
function offerOf(card: Card, { fromBase, fromBaseReason, version, blocked, pr: placed }: Plan, hasOpenSprint: boolean): PreviewItem {
  const { branch: _branch, ...pr } = placed ?? { branch: null };
  return {
    pr: 'prUrl' in pr ? pr : null,
    cardId: card.id, contentHash: contentHash(card), agentRequest: cardAgentRequest(card, { fromBase }), workflow: version, fromBase, ...(fromBaseReason && { fromBaseReason }),
    blocked: readyGaps(card, hasOpenSprint).length > 0 ? 'not_ready' : blocked, size: card.size, workflowId: card.workflow,
  };
}

type Previous = (projectId: string, card: Card) => string | null;
type States = (projectId: string, cards: readonly BoardCard[]) => Promise<Map<string, AcceptState>>;

/** `null` = chưa nhận, hoặc nội dung hay bản workflow đã đổi từ lúc nhận. */
const currentWork = (deps: BoardDeps, previous: Previous, read: (cardId: string) => AcceptRow | undefined, states: States) =>
  async (projectId: string, found: BoardCard): Promise<AcceptedWork | null> => {
    const { id } = found.card;
    const source = previous(projectId, found.card);
    // Người khác có thể vừa đẩy vào PR: đọc lại rồi mới so với điều đã nhận (R23). Mở PR mới thì không cần PR cũ.
    if (source !== null && read(id)?.prTarget === 'continue') await deps.pr?.refresh(source, 0);
    const plan = await planOf(deps, projectId, found.card, source);
    const valid = (await states(projectId, [found])).get(id)?.accept === 'accepted';
    const row = valid ? read(id) : undefined;
    // Hai lần tra cho kết quả khác nhau thì không chạy theo cách người dùng chưa đồng ý.
    if (!row || (row.mode === 'from_base') !== plan.fromBase) return null;
    const { fromBase, forkFrom, blocked, params, agentReady } = plan;
    return { workflow: { source: row.source, hash: row.hash }, fromBase, forkFrom, continues: continuesOf(row, plan.pr), blocked, params, agentReady, prBlock: blockOf(row, plan.pr) };
  };

const ACCEPTED_SQL = 'SELECT content_hash AS contentHash, workflow_source AS source, workflow_hash AS hash, mode, pr_target AS prTarget, pr_head AS prHead FROM board_accept WHERE card_id = ?';

const SAVE_SQL = `INSERT OR REPLACE INTO board_accept (card_id, project_id, content_hash, workflow_source, workflow_hash, mode, accepted_at, station_epoch, station_seq, pr_target, pr_head)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Lần nhận từ bản app trước chưa ghi nơi sửa, hay PR đã khác lúc nhận. */
const whyPlace = ({ prTarget }: AcceptRow): Pick<AcceptState, 'prChanged' | 'placeMissing'> => (prTarget === null ? { placeMissing: true } : { prChanged: true });

/** Vì sao máy chưa tự bắt đầu được một thẻ, do PR. PR đọc hỏng mà lịch nền đã thôi đọc thì thử lại ở đây. */
function waitingPr(deps: BoardDeps, row: AcceptRow | undefined, plan: Plan | undefined): AcceptedWork['prBlock'] {
  const block = row && plan ? blockOf(row, plan.pr) : null;
  if (block === 'pr_unreadable' && plan?.forkFrom) void deps.pr?.refresh(plan.forkFrom, RETRY_MS);
  return block;
}

/** Thẻ agent của người này. Gọi một lần cho cả lượt: đọc cài đặt là đọc DB, mà bảng có tới 5 000 thẻ (T-17-61). */
function mineNow(deps: BoardDeps): (card: Card) => boolean {
  const me = deps.settings.get().joined?.memberId;
  return (card) => card.mode === 'agent' && card.assigneeId !== null && card.assigneeId === me;
}

function candidatesOf(deps: BoardDeps, b: BoardSnapshot | null): Card[] {
  const mine = mineNow(deps);
  return (b?.cards ?? []).filter(({ card, claim }) => card.state === 'ready' && claim === null && mine(card)).map(({ card }) => card).sort((x, y) => x.position - y.position);
}

/** Mở màn nhận thì đọc lại PR, trừ khi vừa đọc xong. */
const SHOWN_MS = 60_000;
const RETRY_MS = 30 * 60_000;

export function createAccept({ db, events, now }: BoardServices, deps: BoardDeps, mirror: Mirror) {
  const read = (cardId: string): AcceptRow | undefined => db.prepare(ACCEPTED_SQL).get<AcceptRow>(cardId);
  const previous: Previous = (projectId, card) => previousSession(db, projectId, card);
  /** Chỉ cỡ M đổi tham số của session (R7), nên các cỡ khác dùng chung lần tra. */
  const flowKey = (projectId: string, card: Card): string => `${card.workflow} ${card.size === 'M'} ${card.rework.length > 0} ${previous(projectId, card) ?? ''}`;

  /** Mỗi workflow chỉ tra một lần (thẻ cỡ M tra riêng), dù nhiều thẻ cùng dùng; lần sửa thì tra ở commit của session trước. */
  async function plans(projectId: string, cards: readonly Card[]): Promise<Plans> {
    const asked = [...new Map(cards.map((c) => [flowKey(projectId, c), c]))];
    const found = new Map(await Promise.all(asked.map(async ([key, c]) => [key, await planOf(deps, projectId, c, previous(projectId, c))] as const)));
    return (card) => found.get(flowKey(projectId, card));
  }

  async function states(projectId: string, cards: readonly BoardCard[], known?: Plans): Promise<Map<string, AcceptState>> {
    const mine = mineNow(deps);
    const accepted = cards.flatMap(({ card }) => [mine(card) ? read(card.id) : undefined].flatMap((row) => (row ? [{ card, row }] : [])));
    // Thẻ đã bắt đầu thì session giữ cách làm và bản workflow của nó; file đổi sau đó không còn liên quan.
    const waiting = accepted.filter(({ card, row }) => card.state === 'ready' && row.contentHash === contentHash(card));
    const planFor = known ?? await plans(projectId, waiting.map(({ card }) => card));
    const stateOf = ({ card, row }: (typeof accepted)[number]): AcceptState => {
      if (row.contentHash !== contentHash(card)) return { accept: 'stale' };
      if (card.state !== 'ready') return { accept: 'accepted' };
      const plan = planFor(card);
      if (!plan || (row.mode === 'from_base') !== plan.fromBase || !sameWorkflow(plan.version, row)) return { accept: 'stale' };
      return stillChosen(row, plan.pr) ? { accept: 'accepted' } : { accept: 'stale', ...whyPlace(row) };
    };
    return new Map(accepted.map((a) => [a.card.id, stateOf(a)]));
  }

  const candidates = (b: BoardSnapshot | null): Card[] => candidatesOf(deps, b);

  /** Mọi thẻ nhận được, theo bản hiện tại. Tra workflow xong mới đọc bảng, để không nhận theo bảng đã cũ. */
  async function offers(projectId: string): Promise<{ board: BoardSnapshot | null; items: PreviewItem[] }> {
    const planFor = await plans(projectId, candidates(await mirror.board(projectId)));
    const b = await mirror.board(projectId);
    const hasOpenSprint = b?.sprints.some((s) => s.state === 'open') ?? false;
    const items = candidates(b).flatMap((card): PreviewItem[] => {
      const plan = planFor(card);
      // Workflow của thẻ vừa đổi trong lúc tra: bỏ qua, màn hình sẽ hỏi lại khi bảng báo đổi.
      if (!plan) return [];
      return [offerOf(card, plan, hasOpenSprint)];
    });
    return { board: b, items };
  }

  return {
    states, plans, candidates,
    prBlock: (card: Card, plan: Plan | undefined) => waitingPr(deps, read(card.id), plan),
    current: currentWork(deps, previous, read, states),

    async preview(projectId: string): Promise<ApiOutput<'board.acceptPreview'>> {
      linkedStation(deps, projectId);
      const sources = new Set(candidates(await mirror.board(projectId)).map((c) => previous(projectId, c)));
      await Promise.all([...sources].map((id) => id !== null && deps.pr?.refresh(id, SHOWN_MS)));
      const { board, items } = await offers(projectId);
      const state = await states(projectId, board?.cards ?? []);
      return { items: items.filter((i) => state.get(i.cardId)?.accept !== 'accepted').slice(0, ACCEPT_MAX) };
    },

    /** Chỉ nhận đúng những gì đã hiện; thẻ khác bản hiện tại hoặc đang bị chặn thì vào `changed`. */
    async accept({ projectId, items }: ApiInput<'board.card.accept'>): Promise<ApiOutput<'board.card.accept'>> {
      linkedStation(deps, projectId);
      const { board, items: offered } = await offers(projectId);
      const current = new Map(offered.map((i) => [i.cardId, i]));
      const wanted = [...new Map(items.map((i) => [i.cardId, i])).values()];
      const accepted = wanted.filter((i) => {
        const c = current.get(i.cardId);
        return c !== undefined && c.blocked === null && c.contentHash === i.contentHash && c.fromBase === i.fromBase && sameWorkflow(c.workflow, i.workflow)
          && (c.pr === null ? !i.pr : !!i.pr && canChoose(c.pr, i.pr));
      });
      const taken = new Set(accepted.map((i) => i.cardId));
      if (accepted.length > 0) events.transact((emit) => {
        for (const { cardId, contentHash: hash, workflow, fromBase: base, pr } of accepted) {
          db.prepare(SAVE_SQL).run(cardId, projectId, hash, workflow.source, workflow.hash, base ? 'from_base' : 'normal', now(), board?.epoch ?? null, board?.seq ?? null, pr?.target ?? null, pr?.target === 'continue' ? pr.headSha : null);
          emit({ type: 'board_card_accepted', actor: 'user', payload: { projectId, cardId, contentHash: hash, workflowHash: workflow.hash } });
        }
      });
      return { accepted: [...taken], changed: wanted.map((i) => i.cardId).filter((id) => !taken.has(id)) };
    },
  };
}
export type Accept = ReturnType<typeof createAccept>;
