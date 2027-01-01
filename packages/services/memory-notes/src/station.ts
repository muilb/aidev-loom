// Cổng tới trạm của phần ghi nhớ và bài học (F15 R37–R39, F17 R50, R52). `service-board` nối; gói này không biết kết nối hay bảng việc.
import type { MemoryNote, MemoryNoteHold, StationNote, StationNoteReply } from '@aidev/contracts';
import { cleanContent } from './clean.ts';

/** Phần gửi lên trạm; vắng = máy không có phần nối trạm. */
export interface NoteStation {
  /** Project đang ghép với trạm và máy đã tham gia. */
  linked(projectId: string): boolean;
  /** Vì sao chưa lên trạm; undefined = đã lên, đã chốt, hoặc project chưa ghép với trạm. */
  hold(note: MemoryNote): MemoryNoteHold | undefined;
  /** Người dùng bấm "Đưa lên trạm". */
  send(note: MemoryNote): void;
  /** Chữ vừa đổi, hoặc ghi nhớ vừa bị bỏ hay vừa thành bài học: huỷ lệnh đang chờ. Gọi trong transaction. */
  forget(noteId: string): void;
  /** Ghi nhớ vừa được lấy lại. */
  sync(): void;
  lessons: StationLessons;
}

/** Ghi nhớ của một sprint lúc này, kèm tên để ghi vào bài học. */
export interface StationSprint {
  /** Tên sprint; null = bảng không còn sprint này. */
  name: string | null;
  notes: readonly StationNote[];
  /** Thành viên của máy này. */
  me: string;
  memberName(id: string): string | null;
  /** Ví dụ `WS-12`; null = bảng không còn thẻ này. */
  cardKey(id: string): string | null;
}
export interface StationLessons {
  /** Không đọc được thì ném lỗi có mã: chưa ghép, mất kết nối, trạm cũ. */
  sprint(projectId: string, sprintId: string): Promise<StationSprint>;
  /** Giữ việc tạo PR cho máy này. */
  begin(noteIds: readonly string[]): Promise<StationNoteReply>;
  /** `prUrl` null = nhường cho máy khác. `commandId`: gửi lại cùng mã thì trạm chỉ nhận một lần. */
  end(noteIds: readonly string[], prUrl: string | null, commandId?: string): Promise<StationNoteReply>;
}

/** Ghi nhớ trên trạm như một ghi nhớ của máy này. Người khác gõ nên chữ được làm sạch như lúc lưu ở máy. */
export const fromStation = (projectId: string, n: StationNote): MemoryNote => ({
  id: n.id, projectId, origin: n.origin, state: n.state, rev: n.rev, edited: n.edited, content: cleanContent(n.content), stop: n.stop, lesson: n.lesson, onStation: true,
  source: { sessionId: null, stepId: null, cardId: n.cardId, commit: n.commit, prUrl: n.prUrl }, createdAt: n.createdAt, decidedAt: n.decidedAt,
});
