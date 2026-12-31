// File nào của repo là nguồn cho "Soạn workflow" (F05 R13).
import { sensitiveRepoPath } from '@aidev/kernel';

/** Agent con và hook là thứ được dựa vào, không phải quy trình; `.aidev/` là cấu hình của app; `node_modules` là code của người khác. */
const SKIPPED = /^\.claude\/(?:agents|hooks)\/|^\.aidev\/|(?:^|\/)node_modules\//i;
export const isSource = (p: string): boolean => /\.md$/i.test(p) && p.length <= 1024 && !SKIPPED.test(p) && sensitiveRepoPath(p) === null;
