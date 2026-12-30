// Tạo thẻ từ danh sách nháp của engine giả (F17 R45; T-17-88): đi lần lượt, dừng khi đứt nối hay khi trùng tiêu đề, "Tạo tiếp" không tạo hai
// lần. Không giả: mã của từng lệnh, trạm từ chối một thẻ, và nhớ qua lần mở lại app.
import { type ApiParsedInput, type DraftSend, type DraftSource, redactDraft, sameTitleFinder, STATION_LIMITS } from '@aidev/contracts';
import { toApiError } from '../../engine/transport.ts';
import type { cardHandlers } from './fake-commands.ts';
import { fail, type Handlers, type Store } from './fake-store.ts';

type Cards = ApiParsedInput<'board.drafts.create'>['cards'];
type Item = DraftSend['items'][number];

export function draftHandlers(s: Store, { 'board.card.save': save }: Pick<ReturnType<typeof cardHandlers>, 'board.card.save'>, emit: (projectId: string, source: DraftSource) => void, stepMs: number) {
  const sends = new Map<string, DraftSend>();
  const keyOf = (projectId: string, source: DraftSource) => JSON.stringify([projectId, source]);

  async function run(projectId: string, source: DraftSource, todo: Cards): Promise<void> {
    const key = keyOf(projectId, source);
    const put = (patch: Partial<DraftSend>, item?: Item) => {
      const now = sends.get(key) ?? { state: 'sending', items: [] };
      sends.set(key, { ...now, ...patch, items: now.items.map((i) => (i.index === item?.index ? item : i)) });
      emit(projectId, source);
    };
    for (const { index, draft, allowSameTitle } of todo) {
      const same = sameTitleFinder(s.boardOf(projectId).cards.map((c) => c.card))(draft.title).map((c) => c.id);
      if (same.length > 0 && !allowSameTitle) return put({ state: 'stopped', reason: 'draft_same_title' }, { index, step: 'waiting', same });
      await new Promise((r) => setTimeout(r, stepMs));
      try {
        const { id } = save({ projectId, draft: redactDraft(draft) });
        put({}, { index, step: 'created', cardId: id, number: s.cardOf(projectId, id).card.number });
      } catch (e) {
        return put({ state: 'stopped', reason: (toApiError(e).reason ?? 'other') as NonNullable<DraftSend['reason']> }, { index, step: 'sent' });
      }
    }
    put({ state: 'finished' });
  }

  return {
    'board.drafts.get': ({ projectId, source }) => ({ send: sends.get(keyOf(projectId, source)) ?? null }),
    'board.drafts.create': ({ projectId, source, cards }) => {
      const key = keyOf(projectId, source);
      const last = sends.get(key);
      if (last?.state === 'sending') fail('drafts_sending');
      const made = last?.items.filter((i) => i.step === 'created') ?? [];
      const todo = cards.filter((c) => !made.some((m) => m.index === c.index));
      if (todo.length === 0) return last ?? { state: 'finished', items: [] };
      s.writable();
      if (s.boardOf(projectId).cards.length + todo.length > STATION_LIMITS.cards) fail('limit_reached');
      const items = [...made, ...todo.map(({ index }): Item => ({ index, step: 'waiting' }))].sort((a, b) => a.index - b.index);
      const sending: DraftSend = { state: 'sending', items };
      sends.set(key, sending);
      setTimeout(() => void run(projectId, source, todo), 0);
      return sending;
    },
  } satisfies Partial<Handlers>;
}
