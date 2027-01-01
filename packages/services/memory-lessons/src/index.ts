// @aidev/service-memory-lessons — từ bài học đã chọn thành đúng nội dung các file của kho (F15 R39, ADR-047). Hàm thuần: không DB, không git.
export { lessonTitles } from './moc.ts';
export { repoPath, usableNotePaths } from './paths.ts';
export { buildLessonFiles } from './plan.ts';
export { fromEdit, typedSource } from './sources.ts';
export { suggestId } from './suggest.ts';
export type { LessonAction, LessonChoice, LessonCut, LessonFile, LessonIssue, LessonLang, LessonNote, LessonPlan, LessonStore, LessonStamp } from './types.ts';
