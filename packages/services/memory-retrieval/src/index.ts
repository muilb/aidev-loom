// @aidev/service-memory-retrieval — phần truy xuất của memory dự án (F15, ADR-018): từ các mục đã đọc tới khối chèn vào prompt.
// Chuyển dần từ `service-memory`: T-15-26 (hàm dùng chung), T-15-27 (index, chiến lược), T-15-28 (`Packer`, `select`, thử truy xuất).
// Chỉ phụ thuộc `@aidev/contracts` (`memory-retrieval-only-contracts`): nguồn, DB, git, chỗ lưu khối đều truyền vào qua tham số.
// Chỉ export tên có nơi dùng ngoài gói.
export { EPISODE_TAGS, norm } from './context.ts';
export { fileIndex, globSegments, globWithin, GlobWorkError, type RepoFiles, Work } from './glob.ts';
export type { MemoryIndexDb } from './index-store.ts';
export { INDEX_LIMITS } from './index-view.ts';
export { createMemoryIndexes, type MemoryIndexes, type MemoryView } from './indexes.ts';
export { createNavigateStrategy } from './navigate.ts';
export { fail, publicId } from './public.ts';
export { createScoreStrategy, SCORE_WEIGHTS } from './score.ts';
export { foldText } from './search-text.ts';
export { runShadow, type ShadowSkip, shadowUsage } from './shadow.ts';
export { clip, clipBytes, safeLine, safeText, usablePath, within } from './text.ts';
export { estimateMemoryTokens, langOf, TokenMeter } from './tokens.ts';
export { type ChangedSince, type ChangeQuery, createVerifyMarker, retrieveVerified, VERIFY_LIMITS, type VerifyGit, type VerifyMarker, type VerifyMarks, withVerify } from './verify.ts';
