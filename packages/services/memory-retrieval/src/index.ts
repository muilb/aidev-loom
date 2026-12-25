// @aidev/service-memory-retrieval — phần truy xuất của memory dự án (F15, ADR-018): từ các mục đã đọc tới khối chèn vào prompt.
// Tách từ `service-memory` ở T-15-26, T-15-27, T-15-28. Nguồn memory, lint, snapshot và handler `memory.*` ở lại `service-memory`.
// Chỉ phụ thuộc `@aidev/contracts` (`memory-retrieval-only-contracts`): nguồn, DB, git, chỗ lưu khối đều truyền vào qua tham số.
// Chỉ export tên có nơi dùng ngoài gói.
export { EPISODE_TAGS, norm } from './context.ts';
export { fileIndex, globSegments, globWithin, GlobWorkError, type RepoFiles, Work } from './glob.ts';
export type { MemoryIndexDb } from './index-store.ts';
export { INDEX_LIMITS } from './index-view.ts';
export { createMemoryIndexes, type MemoryView } from './indexes.ts';
export { fail, publicId } from './public.ts';
export { foldText } from './search-text.ts';
export { createMemoryGateway, type MemoryBlockStore, type MemorySnapshotConfig, requestFiles, type StoredBlock } from './select.ts';
export { clip, clipBytes, safeLine, safeText, usablePath, within } from './text.ts';
export { estimateMemoryTokens, langOf } from './tokens.ts';
export { tryRetrieve } from './try-retrieve.ts';
export { type ChangedSince, type ChangeQuery, createVerifyMarker, type VerifyGit, type VerifyMarker, type VerifyMarks } from './verify.ts';
