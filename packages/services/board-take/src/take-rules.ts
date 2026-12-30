// Máy có được tự lấy thẻ lúc này không, lấy thẻ nào, và nếu không thì vì sao (F17 R12, R13, R14). Hàm thuần: bên gọi (`taker.ts`,
// T-17-37 phần 2) chụp trạng thái rồi đưa vào, nên mọi giới hạn thử được mà không cần session hay trạm.
import { type BoardSettings, type BoardStatus, type ReworkPr, WAIT_REASONS } from '@aidev/contracts';

type Waiting = BoardStatus['waiting'][number];
type Reason = Waiting['reason'];

/** Số session từ thẻ đang chờ người duyệt mà từ đó máy ngừng lấy việc mới (R13). */
export const APPROVALS_LIMIT = 3;
/** Số việc lỗi liên tiếp mà từ đó máy ngừng lấy việc mới (R13). */
export const FAILED_LIMIT = 2;

/** Mọi số đếm chỉ tính session từ thẻ trên máy này. */
export interface TakeSnapshot {
  settings: Pick<BoardSettings, 'level' | 'paused' | 'hours' | 'maxSessions' | 'dailyTokens'>;
  connection: BoardStatus['connection'];
  /** Đang nối mà không bảng nào tải được: không biết có việc hay không, nên luôn nêu lý do. */
  unread: boolean;
  /** Giờ của máy, `HH:MM`. */
  clock: string;
  /** Đang chạy hoặc đang xếp hàng. */
  sessions: number;
  approvals: number;
  /** Đếm lại từ 0 khi một việc tới bước duyệt thay đổi, hoặc khi người dùng bấm "Nhận tiếp". */
  failedStreak: number;
  tokensToday: number;
}

/** Thẻ của người này đang "Sẵn sàng", đã nhận trên máy này và chưa máy nào giữ. */
export interface TakeCard {
  cardId: string;
  projectId: string;
  /** Thứ tự trong cột "Sẵn sàng" của project. */
  position: number;
  /** Số bản của thẻ lúc chụp. */
  rev: number;
  /** `stale` = "Cần nhận lại" (R11), `refused` = bị từ chối đủ số lần (R14): cả hai bị bỏ qua, xét thẻ dưới. */
  accept: 'accepted' | 'stale' | 'refused';
  projectTrusted: boolean;
  workflowTrusted: boolean;
  /** Agent mà workflow dùng đã đăng nhập. */
  agentReady: boolean;
  /** PR của lần sửa đang có session khác sửa, hoặc chưa đọc được. */
  pr: ReworkPr['block'];
}

/** `cardId: null` = chưa lấy gì; `waiting` rỗng khi đó là không có việc để lấy, hoặc mức 0. */
export interface TakeDecision {
  cardId: string | null;
  waiting: Waiting[];
}

/** `to` không tính vào giờ chạy; `from` sau `to` là chạy qua nửa đêm. */
function insideHours(hours: BoardSettings['hours'], clock: string): boolean {
  if (hours === null) return true;
  const { from, to } = hours;
  return from < to ? from <= clock && clock < to : from <= clock || clock < to;
}

function machineReasons({ settings, connection, clock, ...now }: TakeSnapshot): Waiting[] {
  const waiting: Waiting[] = [];
  if (connection !== 'online') waiting.push({ reason: connection === 'version_mismatch' ? 'version_mismatch' : 'offline' });
  else if (now.unread) waiting.push({ reason: 'board_unavailable' });
  if (settings.paused) waiting.push({ reason: 'paused' });
  if (!insideHours(settings.hours, clock)) waiting.push({ reason: 'outside_hours' });
  if (now.sessions >= settings.maxSessions) waiting.push({ reason: 'sessions_full', value: now.sessions });
  if (now.approvals >= APPROVALS_LIMIT) waiting.push({ reason: 'approvals_full', value: now.approvals });
  if (now.failedStreak >= FAILED_LIMIT) waiting.push({ reason: 'failed_streak', value: now.failedStreak });
  if (now.tokensToday >= settings.dailyTokens) waiting.push({ reason: 'daily_tokens', value: now.tokensToday });
  return waiting;
}

function cardReasons(card: TakeCard): Reason[] {
  const reasons: Reason[] = [];
  if (!card.projectTrusted) reasons.push('project_untrusted');
  if (!card.workflowTrusted) reasons.push('workflow_untrusted');
  if (!card.agentReady) reasons.push('agent_not_ready');
  if (card.pr !== null) reasons.push(card.pr);
  return reasons;
}

/** Thẻ trên cùng của từng project, giữ thứ tự project mà bên gọi đưa vào. */
function topCards(cards: readonly TakeCard[]): TakeCard[] {
  const top = new Map<string, TakeCard>();
  for (const card of cards) {
    const current = top.get(card.projectId);
    if (!current || card.position < current.position) top.set(card.projectId, card);
  }
  return [...top.values()];
}

/**
 * Lấy thẻ đã nhận trên cùng của project đầu tiên lấy được (R12). Thẻ trên cùng bị chặn thì không nhảy qua nó trong cùng project, vì thứ tự là
 * do nhóm xếp; project khác vẫn chạy.
 */
export function decideTake(now: TakeSnapshot, cards: readonly TakeCard[]): TakeDecision {
  if (now.settings.level === 0 || (cards.length === 0 && !now.unread)) return { cardId: null, waiting: [] };
  const accepted = cards.filter((c) => c.accept === 'accepted');
  const checked = topCards(accepted).map((card) => ({ card, reasons: cardReasons(card) }));
  const next = checked.find((c) => c.reasons.length === 0);
  const machine = machineReasons(now);
  if (next && machine.length === 0) return { cardId: next.card.cardId, waiting: [] };
  // Đã có thẻ lấy được thì lý do riêng của thẻ khác không phải điều đang chặn máy.
  const blocked: Waiting[] = next ? [] : [...new Set(checked.flatMap((c) => c.reasons))].map((reason) => ({ reason }));
  const count = (accept: TakeCard['accept']): number => cards.filter((c) => c.accept === accept).length;
  if (accepted.length === 0 && count('stale') > 0) blocked.push({ reason: 'needs_accept', value: count('stale') });
  if (!next && count('refused') > 0) blocked.push({ reason: 'card_refused', value: count('refused') });
  return { cardId: null, waiting: [...machine, ...blocked].sort((a, b) => WAIT_REASONS.indexOf(a.reason) - WAIT_REASONS.indexOf(b.reason)) };
}
