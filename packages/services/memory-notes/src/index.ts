// @aidev/service-memory-notes — ghi nhớ tạm và bài học (F15 §4.5, ADR-043 §7).
export { lessonBody } from './files/body.ts';
export { lessonTitles } from './files/moc.ts';
export { usableNotePaths } from './files/paths.ts';
export { buildLessonFiles } from './files/plan.ts';
export { fromEdit } from './files/sources.ts';
export { suggestId, suggestSummary, suggestType } from './files/suggest.ts';
export type { LessonAction, LessonChoice, LessonCut, LessonFile, LessonIssue, LessonLang, LessonNote, LessonPlan, LessonStore, LessonStamp } from './files/types.ts';
export { cleanContent } from './clean.ts';
export { registerMemoryNoteHandlers } from './handlers.ts';
export { fromStation, type NoteStation, type StationLessons, type StationSprint } from './station.ts';
export { filesHash, type LessonBase, type LessonCommit, type LessonGit, type LessonPr } from './lesson-git.ts';
export { createNotesPort, type NotesPortDeps, type SessionFiles } from './port.ts';
export { createNoteStore, type NoteStore } from './store.ts';
