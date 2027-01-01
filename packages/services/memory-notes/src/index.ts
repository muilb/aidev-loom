// @aidev/service-memory-notes — ghi nhớ tạm và bài học (F15 §4.5, ADR-043 §7).
export { lessonBody, type LessonLang } from './files/body.ts';
export { usableNotePaths } from './files/paths.ts';
export { buildLessonFiles } from './files/plan.ts';
export { suggestId, suggestSummary, suggestType } from './files/suggest.ts';
export type { LessonAction, LessonChoice, LessonFile, LessonIssue, LessonNote, LessonPlan, LessonStore, LessonStamp } from './files/types.ts';
