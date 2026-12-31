// Máy tự lấy thẻ đã nhận (F17 R12, R13, R14): mỗi lần có gì đổi thì chụp trạng thái, hỏi `take-rules.ts`, rồi bắt đầu thẻ như người
// dùng bấm "Bắt đầu". Bắt đầu hỏng thì dừng lượt, chờ lần đổi sau.
import { ApiFailure, type ApiInput, type BoardStatus } from '@aidev/contracts';
import type { Connection } from '@aidev/service-station-link';
import type { AcceptedCards, ReadBoard, TakeDeps, TakeServices } from './ports.ts';
import { createRefusals, type StartRefused } from './refusals.ts';
import { createTakeList } from './take-list.ts';
import { decideTake, type TakeCard } from './take-rules.ts';
import { createWorkState } from './work-state.ts';

/** Gộp nhiều thay đổi liền nhau thành một lượt. */
const SETTLE_MS = 200;
/** Giờ chạy, ngày mới, tin cậy workflow và đăng nhập agent đổi mà không có event nào ở đây. */
const EVERY_MS = 30_000;
/** Event có thể đổi số session từ thẻ đang chạy, đang chờ duyệt hay đã lỗi. */
const EVENTS = new Set(['session_state', 'approval_requested', 'approval_decided', 'board_card_released']);

export interface TakerDeps {
  services: TakeServices;
  deps: Omit<TakeDeps, 'sessions'>;
  connection: Pick<Connection, 'view'>;
  read: ReadBoard;
  accepted: AcceptedCards;
  start(input: ApiInput<'board.card.start'>): Promise<unknown>;
  /** Lý do chờ vừa đổi. */
  onChange(): void;
  /** Máy vừa bỏ qua thẻ này, vừa xét lại nó, hoặc vừa thấy nó thành hay thôi "Cần nhận lại". */
  onCard(projectId: string, cardId: string): void;
}
export interface Taker {
  waiting(): BoardStatus['waiting'];
  /** Vì sao máy đang bỏ qua bản này của thẻ (R14). */
  skipped(card: Pick<TakeCard, 'cardId' | 'rev'>): StartRefused | undefined;
  /** Người dùng bấm "Nhận tiếp": xét lại mọi thẻ đã bỏ qua. */
  reconsider(): void;
  /** Có gì đó vừa đổi: xét lại. */
  kick(): void;
  close(): void;
}

/** Workflow đổi thì trạm không có tin nào: chỉ lượt xét của máy biết, nên báo từng thẻ thành hay thôi "Cần nhận lại", mỗi lần đổi một lần. */
function staleTeller(onCard: TakerDeps['onCard']): (known: readonly TakeCard[]) => void {
  let stale = new Set<string>();
  return (known) => {
    const before = stale;
    stale = new Set(known.filter((c) => c.accept === 'stale').map((c) => c.cardId));
    for (const { cardId, projectId } of known) if (before.has(cardId) !== stale.has(cardId)) onCard(projectId, cardId);
  };
}

export function createTaker({ services, deps, connection, read, accepted, start, onChange, onCard }: TakerDeps): Taker {
  const work = createWorkState(services);
  const cards = createTakeList(services, deps, read, accepted);
  const tellStale = staleTeller(onCard);
  const refusals = createRefusals(() => kick());
  let waiting: BoardStatus['waiting'] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let again = false;
  let closed = false;

  const wanted = ({ level, joined } = deps.settings.get()): boolean => level > 0 && joined !== null;

  function show(next: BoardStatus['waiting']): void {
    if (JSON.stringify(next) === JSON.stringify(waiting)) return;
    waiting = next;
    onChange();
  }

  /** Lấy tới khi không lấy thêm được. */
  async function turn(): Promise<void> {
    while (!closed) {
      const before = connection.view().connection;
      // Không nối thì `decideTake` không lấy gì: đọc bản cũ chỉ để nói được vì sao chờ, kể cả khi app vừa mở (R14).
      const { cards: known, unread } = wanted() ? await cards(before === 'online' ? 'take' : 'explain') : { cards: [], unread: false };
      const found = known.map((c): TakeCard => (refusals.skipped(c) ? { ...c, accept: 'refused' } : c));
      // Đọc cài đặt và số đếm sau khi đã tra xong bảng: người dùng có thể vừa bấm "Tạm dừng".
      const settings = deps.settings.get();
      const now = services.now();
      const decision = decideTake({ settings, connection: before === 'online' ? connection.view().connection : before, unread, ...work(now, settings.resumedAt) }, wanted() ? found : []);
      if (closed) return;
      show(decision.waiting);
      tellStale(known);
      const card = found.find((c) => c.cardId === decision.cardId);
      if (!card || refusals.resting(card)) return;
      const done = await refusals.attempt(card, () => start({ projectId: card.projectId, cardId: card.cardId, expectedRev: card.rev }));
      if (done === 'retry') return;
      if (done === 'skipped') onCard(card.projectId, card.cardId);
    }
  }

  function kick(): void {
    if (closed) return;
    if (busy) return void (again = true);
    timer ??= setTimeout(() => {
      timer = undefined;
      busy = true;
      // Trạm hay lõi từ chối thì chỉ dừng lượt: lý do đã nằm ở lịch sử thẻ hoặc ở trạng thái nối.
      void turn().catch((err: unknown) => (err instanceof ApiFailure ? undefined : deps.onError?.(err))).finally(() => {
        busy = false;
        if (again) kick();
        again = false;
      });
    }, SETTLE_MS);
    timer.unref();
  }

  const every = setInterval(kick, EVERY_MS);
  every.unref();
  const unsubscribe = services.bus.subscribe((events) => {
    if (events.some((e) => EVENTS.has(e.type))) kick();
  });
  kick();

  return {
    kick,
    waiting: () => waiting,
    skipped: refusals.skipped,
    reconsider: () => refusals.clear().forEach((c) => onCard(c.projectId, c.cardId)),
    close() {
      closed = true;
      refusals.clear();
      clearTimeout(timer);
      clearInterval(every);
      unsubscribe();
    },
  };
}
