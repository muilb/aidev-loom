// Nhận việc trước khi agent chạy (F17 R10, R11; INV-22): lưu mã băm của đúng nội dung và bản workflow người dùng đã thấy. Một trong
// các thứ đó đổi thì lần nhận mất hiệu lực. Lần nhận chỉ nằm trên máy này, trạm không biết.
import { createHash } from 'node:crypto';
import {
  ACCEPT_MAX, type ApiInput, type ApiOutput, type BoardCard, type BoardSnapshot, type Card, cardAgentRequest, cardHashInput, type ExpectedWorkflow, readyGaps,
} from '@aidev/contracts';
import { linkedStation } from './edits.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps, BoardServices, WorkflowVersion } from './ports.ts';
import { previousSession } from './rework.ts';

type PreviewItem = ApiOutput<'board.acceptPreview'>['items'][number];
/** Lần nhận còn đúng của một thẻ; `blocked`: vì sao workflow chưa chạy được trên máy này. */
export interface AcceptedWork {
  workflow: ExpectedWorkflow;
  fromBase: boolean;
  /** Lần sửa: session mà session mới tách ra (R23). */
  forkFrom: string | null;
  blocked: WorkflowVersion['blocked'];
}
export type AcceptState = ApiOutput<'board.get'>['local'][number]['accept'];
interface AcceptRow {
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
}

/** Thẻ không có trong lần tra thì `undefined`. */
type Plans = (card: Card) => Plan | undefined;

async function planOf(deps: BoardDeps, projectId: string, card: Card, previous: string | null, why: Plan['fromBaseReason'] = 'no_session'): Promise<Plan> {
  const flow = await deps.workflow(projectId, card.workflow, previous);
  if (flow === 'fork_lost') return planOf(deps, projectId, card, null, 'commit_lost');
  const fromBase = card.rework.length > 0 && previous === null;
  return { ...flow, forkFrom: previous, fromBase, ...(fromBase && { fromBaseReason: why }) };
}

/** Một dòng ở màn nhận việc. */
function offerOf(card: Card, { fromBase, fromBaseReason, version, blocked }: Plan, hasOpenSprint: boolean): PreviewItem {
  return {
    cardId: card.id, contentHash: contentHash(card), agentRequest: cardAgentRequest(card, { fromBase }), workflow: version, fromBase, ...(fromBaseReason && { fromBaseReason }),
    blocked: readyGaps(card, hasOpenSprint).length > 0 ? 'not_ready' : blocked, size: card.size, workflowId: card.workflow,
  };
}

type States = (projectId: string, cards: readonly BoardCard[]) => Promise<Map<string, AcceptState>>;

/** `null` = chưa nhận, hoặc nội dung hay bản workflow đã đổi từ lúc nhận. */
const currentWork = (deps: BoardDeps, previous: (card: Card) => string | null, read: (cardId: string) => AcceptRow | undefined, states: States) =>
  async (projectId: string, found: BoardCard): Promise<AcceptedWork | null> => {
    const { id } = found.card;
    const plan = await planOf(deps, projectId, found.card, previous(found.card));
    const valid = (await states(projectId, [found])).get(id) === 'accepted';
    const row = valid ? read(id) : undefined;
    // Hai lần tra cho kết quả khác nhau thì không chạy theo cách người dùng chưa đồng ý.
    if (!row || (row.mode === 'from_base') !== plan.fromBase) return null;
    return { workflow: { source: row.source, hash: row.hash }, fromBase: plan.fromBase, forkFrom: plan.forkFrom, blocked: plan.blocked };
  };

const ACCEPTED_SQL = 'SELECT content_hash AS contentHash, workflow_source AS source, workflow_hash AS hash, mode FROM board_accept WHERE card_id = ?';

/** Thẻ agent của người này. Gọi một lần cho cả lượt: đọc cài đặt là đọc DB, mà bảng có tới 5 000 thẻ (T-17-61). */
function mineNow(deps: BoardDeps): (card: Card) => boolean {
  const me = deps.settings.get().joined?.memberId;
  return (card) => card.mode === 'agent' && card.assigneeId !== null && card.assigneeId === me;
}

function candidatesOf(deps: BoardDeps, b: BoardSnapshot | null): Card[] {
  const mine = mineNow(deps);
  return (b?.cards ?? []).filter(({ card, claim }) => card.state === 'ready' && claim === null && mine(card)).map(({ card }) => card).sort((x, y) => x.position - y.position);
}

export function createAccept({ db, events, now }: BoardServices, deps: BoardDeps, mirror: Mirror) {
  const read = (cardId: string): AcceptRow | undefined => db.prepare(ACCEPTED_SQL).get<AcceptRow>(cardId);
  const previous = (card: Card): string | null => previousSession(db, card);
  const flowKey = (card: Card): string => `${card.workflow} ${card.rework.length > 0} ${previous(card) ?? ''}`;

  /** Mỗi workflow chỉ tra một lần, dù nhiều thẻ cùng dùng; lần sửa thì tra ở commit của session trước. */
  async function plans(projectId: string, cards: readonly Card[]): Promise<Plans> {
    const asked = [...new Map(cards.map((c) => [flowKey(c), c]))];
    const found = new Map(await Promise.all(asked.map(async ([key, c]) => [key, await planOf(deps, projectId, c, previous(c))] as const)));
    return (card) => found.get(flowKey(card));
  }

  async function states(projectId: string, cards: readonly BoardCard[], known?: Plans): Promise<Map<string, AcceptState>> {
    const mine = mineNow(deps);
    const accepted = cards.flatMap(({ card }) => {
      const row = mine(card) ? read(card.id) : undefined;
      return row ? [{ card, row }] : [];
    });
    const same = accepted.filter(({ card, row }) => row.contentHash === contentHash(card));
    // Thẻ đã bắt đầu thì session giữ cách làm và bản workflow của nó; file đổi sau đó không còn liên quan.
    const waiting = same.filter(({ card }) => card.state === 'ready');
    const planFor = known ?? await plans(projectId, waiting.map(({ card }) => card));
    const valid = ({ card, row }: (typeof accepted)[number]): boolean => {
      const plan = planFor(card);
      return card.state !== 'ready' || (plan !== undefined && (row.mode === 'from_base') === plan.fromBase && sameWorkflow(plan.version, row));
    };
    const current = new Set(same.filter(valid).map(({ card }) => card.id));
    return new Map(accepted.map(({ card }) => [card.id, current.has(card.id) ? 'accepted' : 'stale']));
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
    current: currentWork(deps, previous, read, states),

    async preview(projectId: string): Promise<ApiOutput<'board.acceptPreview'>> {
      linkedStation(deps, projectId);
      const { board, items } = await offers(projectId);
      const state = await states(projectId, board?.cards ?? []);
      return { items: items.filter((i) => state.get(i.cardId) !== 'accepted').slice(0, ACCEPT_MAX) };
    },

    /** Chỉ nhận đúng những gì đã hiện; thẻ khác bản hiện tại hoặc đang bị chặn thì vào `changed`. */
    async accept({ projectId, items }: ApiInput<'board.card.accept'>): Promise<ApiOutput<'board.card.accept'>> {
      linkedStation(deps, projectId);
      const { board, items: offered } = await offers(projectId);
      const current = new Map(offered.map((i) => [i.cardId, i]));
      const wanted = [...new Map(items.map((i) => [i.cardId, i])).values()];
      const accepted = wanted.filter((i) => {
        const c = current.get(i.cardId);
        return c !== undefined && c.blocked === null && c.contentHash === i.contentHash && c.fromBase === i.fromBase && sameWorkflow(c.workflow, i.workflow);
      });
      const taken = new Set(accepted.map((i) => i.cardId));
      if (accepted.length > 0) events.transact((emit) => {
        for (const { cardId, contentHash: hash, workflow, fromBase: base } of accepted) {
          db.prepare('INSERT OR REPLACE INTO board_accept (card_id, project_id, content_hash, workflow_source, workflow_hash, mode, accepted_at, station_epoch, station_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(cardId, projectId, hash, workflow.source, workflow.hash, base ? 'from_base' : 'normal', now(), board?.epoch ?? null, board?.seq ?? null);
          emit({ type: 'board_card_accepted', actor: 'user', payload: { projectId, cardId, contentHash: hash, workflowHash: workflow.hash } });
        }
      });
      return { accepted: [...taken], changed: wanted.map((i) => i.cardId).filter((id) => !taken.has(id)) };
    },
  };
}
export type Accept = ReturnType<typeof createAccept>;
