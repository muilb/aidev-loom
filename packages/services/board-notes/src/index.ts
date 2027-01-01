// @aidev/service-board-notes — gửi ghi nhớ tạm của máy này lên trạm (F17 R50, F15 R37; ADR-043 §7). Không biết bảng việc, không đọc bảng ghi nhớ:
// nội dung, việc nào của thẻ nào và cờ tự gửi do bên gọi đưa vào.
export const PACKAGE_NAME = '@aidev/service-board-notes';
export { autoSendTo, type NoteSession } from './auto-send.ts';
export { createNoteOutbox, type NoteOutbox, type NoteOutboxHooks } from './outbox.ts';
