// Nút chạy và lý do chờ của máy này (F17 R14, R17; T-17-39), hàm thuần.
import type { BoardSettings, BoardStatus } from '@aidev/contracts';

export type Waiting = BoardStatus['waiting'][number];

/** Lý do hiện ở dòng "Chờ: …". Mất kết nối đã có dải riêng nên không nhắc lại. */
export const shownReasons = (status: BoardStatus): Waiting[] => status.waiting.filter((w) => w.reason !== 'offline');

/**
 * "Nhận tiếp" còn đưa số việc lỗi liên tiếp về 0 (R13) và xét lại thẻ đã bỏ qua (AC-17-37), nên hiện cả khi có một trong hai. Mức 0 không tự lấy việc: không có gì
 * để tạm dừng.
 */
export function runButtons(settings: Pick<BoardSettings, 'paused' | 'level'>, status: BoardStatus): { pause: boolean; resume: boolean } {
  return {
    pause: !settings.paused && settings.level > 0,
    resume: settings.paused || status.waiting.some((w) => w.reason === 'failed_streak' || w.reason === 'card_refused'),
  };
}
