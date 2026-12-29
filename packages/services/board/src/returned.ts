// Thẻ bị trả lại ở một máy khác sau khi máy này nhận (F17 R11, T-17-66). Tin trạm đẩy xuống chỉ mang bản mới của thẻ, và máy có thể đã
// mất nối lúc đó, nên tra lịch sử thẻ ngay trước khi xin giữ. Bị trả lại sau lúc tra thì số bản đã đổi, trạm từ chối lần xin.
import { type CardLog, STATION_LIMITS } from '@aidev/contracts';
import { boardFail, type Connection } from '@aidev/service-station-link';
import type { BoardDeps, BoardServices } from './ports.ts';

/** Có người trả lại thẻ thì lần nhận hết hiệu lực (R11): máy chỉ chạy tiếp khi người phụ trách nhận lại. `true` = vừa xoá một lần nhận. */
export const forgetAccept = ({ db }: Pick<BoardServices, 'db'>) => (cardId: string): boolean => db.prepare('DELETE FROM board_accept WHERE card_id = ?').run(cardId).changes > 0;

interface Seen {
  /** Bảng của trạm lúc nhận; `null` = nhận từ trước khi app lưu số này. */
  epoch: string | null;
  seq: number | null;
}

/** Lần trả lại do chính máy này gửi thì đã xử lý lúc gửi: app tự trả vì không tạo được session thì lần nhận vẫn còn (R15). */
function returnedAfter(seq: number, history: CardLog['history'], deviceId: string | undefined): boolean {
  // Trạm chỉ trả các dòng mới nhất: không thấy hết từ lúc nhận thì không chắc được.
  if (history.length >= STATION_LIMITS.cardLog && (history[0]?.seq ?? 0) > seq) return true;
  return history.some((h) => h.seq > seq && h.action === 'card.release' && h.deviceId !== deviceId);
}

/** Ném lỗi nếu lần nhận không còn dùng được, hoặc không tra được. `changed`: lần nhận vừa bị xoá. */
export function createReturned({ db }: Pick<BoardServices, 'db'>, deps: Pick<BoardDeps, 'settings'>, connection: Pick<Connection, 'use'>, changed: (projectId: string, cardId: string) => void) {
  return async (projectId: string, cardId: string, epoch: string): Promise<void> => {
    const seen = db.prepare('SELECT station_epoch AS epoch, station_seq AS seq FROM board_accept WHERE card_id = ?').get<Seen>(cardId);
    const { seq } = seen ?? { seq: null };
    // Trạm khôi phục bản cũ thì số thay đổi đếm lại, không so được.
    const comparable = seq !== null && seen?.epoch === epoch;
    if (comparable && !returnedAfter(seq, (await connection.use((c) => c.cardLog(cardId))).history, deps.settings.get().joined?.deviceId)) return;
    // Người dùng có thể vừa nhận lại trong lúc tra: chỉ xoá đúng lần nhận đã xét.
    if (db.prepare('DELETE FROM board_accept WHERE card_id = ? AND station_seq IS ?').run(cardId, seq).changes > 0) changed(projectId, cardId);
    throw boardFail('conflict', 'not_accepted', { returned: 'true' });
  };
}
export type Returned = ReturnType<typeof createReturned>;
