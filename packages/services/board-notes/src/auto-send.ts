// Ghi nhớ nào tự gửi lên trạm, tới thẻ và sprint nào (F15 R37). Phần về prompt do bước `agent` ghi lại lúc chạy; ở đây xét phần về session.
import type { MEMORY_NOTE_ORIGINS } from '@aidev/contracts';

export interface NoteSession {
  /** Lần giữ thẻ của session, kể cả đã đóng. null = session không làm thẻ nào. */
  claim: { cardId: string; sprintId: string | null } | null;
  /** Session sửa theo góp ý trên PR, hoặc bắt đầu từ một PR. */
  fromPr: boolean;
}

/**
 * null = ở lại máy tới khi người dùng bấm "Đưa lên trạm". `promptSeen`: điều bước đã ghi (`notesAutoSend`); chỉ đúng chữ `ok` mới được, nên
 * lần chạy từ bản app cũ hay bước không ghi gì thì không tự gửi. Ghi nhớ của engine chỉ có mã và số đếm nên không cần điều này (R35).
 */
export function autoSendTo(origin: (typeof MEMORY_NOTE_ORIGINS)[number], session: NoteSession, promptSeen: string | undefined): { cardId: string; sprintId: string } | null {
  const { claim, fromPr } = session;
  if (claim === null || claim.sprintId === null || fromPr || origin === 'user') return null;
  return origin === 'engine' || promptSeen === 'ok' ? { cardId: claim.cardId, sprintId: claim.sprintId } : null;
}
