// @aidev/service-memory-retrieval — phần truy xuất của memory dự án (F15, ADR-018): từ các mục đã đọc tới khối chèn vào prompt.
// Chuyển dần từ `service-memory`: T-15-26 (hàm dùng chung), T-15-27 (index, chiến lược), T-15-28 (`Packer`, `select`, thử truy xuất).
// Chỉ phụ thuộc `@aidev/contracts` (`memory-retrieval-only-contracts`): nguồn, DB, git, chỗ lưu khối đều truyền vào qua tham số.
// Chỉ export tên có nơi dùng ngoài gói.
export { contextFiles, EPISODE_TAGS, norm, tagMatcher } from './context.ts';
export { type FileIndex, fileIndex, globSegments, globWithin, GlobWorkError, type RepoFiles, Work } from './glob.ts';
export { fail, publicId } from './public.ts';
export { countIn, foldText, likePattern, matchExpr, searchTerms } from './search-text.ts';
export { clip, clipBytes, safeLine, safeText, usablePath, within } from './text.ts';
export { estimateMemoryTokens, langOf, TokenMeter } from './tokens.ts';
