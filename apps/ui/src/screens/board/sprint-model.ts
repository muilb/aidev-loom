// Mở và đóng sprint (F17 R8; T-17-21), hàm thuần. Ngày là chuỗi `YYYY-MM-DD` theo lịch, không có giờ.
import { SprintDraftSchema, type ApiInput, type BoardCard, type Card, type Sprint } from '@aidev/contracts';

export type SprintDraft = ApiInput<'board.sprint.open'>['sprint'];

const DAY = 86_400_000;
const FIRST_SPRINT_DAYS = 14;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const addDays = (day: string, n: number) => new Date(time(day) + n * DAY).toISOString().slice(0, 10);

/** Gợi ý từ sprint trước: tên tăng số ở cuối, dài bằng nhau, bắt đầu từ hôm nay. */
export function suggestSprint(prev: Sprint | undefined, today: string): SprintDraft {
  if (!prev) return { name: '', goal: '', startsOn: today, endsOn: addDays(today, FIRST_SPRINT_DAYS - 1) };
  const name = /\d+$/.test(prev.name) ? prev.name.replace(/\d+$/, (n) => String(Number(n) + 1)) : '';
  return { name, goal: '', startsOn: today, endsOn: addDays(today, (time(prev.endsOn) - time(prev.startsOn)) / DAY) };
}

export const invalidSprint = (draft: SprintDraft): ReadonlySet<PropertyKey> =>
  new Set(SprintDraftSchema.safeParse(draft).error?.issues.map((i) => i.path[0] ?? ''));

/** Thẻ phải có chỗ đi khi đóng sprint. */
export const unfinishedCards = (cards: readonly BoardCard[], sprintId: string): Card[] =>
  cards.map((c) => c.card).filter((c) => c.sprintId === sprintId && c.state !== 'done' && c.state !== 'cancelled').sort((a, b) => a.number - b.number);

/** Thẻ đang làm hoặc chờ review đã có người làm nên chỉ sang sprint sau. */
export const canGoBack = (card: Card) => card.state === 'ready';

/** `back`: thẻ người dùng chọn đưa về backlog. Thẻ vừa sang "Đang làm" ở nơi khác thì lựa chọn cũ không còn hiệu lực. */
export function placeCards(cards: readonly Card[], back: ReadonlySet<string>): { toBacklog: string[]; toNext: string[] } {
  const goesBack = (c: Card) => canGoBack(c) && back.has(c.id);
  return { toBacklog: cards.filter(goesBack).map((c) => c.id), toNext: cards.filter((c) => !goesBack(c)).map((c) => c.id) };
}
