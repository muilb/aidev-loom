// @aidev/service-board-notes — gửi ghi nhớ tạm của máy này lên trạm (F17 R50, F15 R37; ADR-043 §7). Không biết bảng việc, không đọc bảng ghi nhớ:
// nội dung, việc nào của thẻ nào và cờ tự gửi đi qua cổng ở `sender.ts`.
export const PACKAGE_NAME = '@aidev/service-board-notes';
export { autoSendTo, type NoteSession } from './auto-send.ts';
export { createNoteSender, type NotePorts, type NoteSender, type SendableNotes } from './sender.ts';
export { createStationLessons, type LessonPorts, type SprintView, type StationLessons } from './station-lessons.ts';
export { registerSprintNotes, type SprintNotePorts } from './sprint-notes.ts';
export { createNoteOutbox, type NoteOutbox, type NoteOutboxHooks } from './outbox.ts';
