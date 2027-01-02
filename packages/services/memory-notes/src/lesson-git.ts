// Cổng git của PR bài học (F15 R39, R40), `engine-host` nối. Không có session: mọi thứ tính từ project và commit base.
import { createHash } from 'node:crypto';
import type { PR_FALLBACK_REASONS } from '@aidev/contracts';
import type { LessonLang, LessonStore } from '@aidev/service-memory-lessons';

export interface LessonBase {
  /** Commit mới nhất của branch base, vừa fetch khi có remote. */
  sha: string;
  remote: string | null;
  /** Mọi đường dẫn file ở commit đó. */
  files: readonly string[];
  store: LessonStore;
}

export interface LessonCommit {
  projectId: string;
  baseSha: string;
  files: readonly { path: string; content: string }[];
  title: string;
  /** Số nhỏ nhất thử cho tên branch `memory-<số>`. */
  from: number;
}

export interface LessonPr { url: string | null; compareUrl?: string; fallbackReason?: (typeof PR_FALLBACK_REASONS)[number] }

export interface LessonGit {
  base(projectId: string): Promise<LessonBase>;
  /** Tên hiển thị của người ở máy này, không bao giờ là email. */
  decider(projectId: string): Promise<string>;
  lang(): LessonLang;
  /** Một commit trên branch mới, sau khi policy của base cho qua. Policy chặn → ném, không để lại branch nào. */
  commit(r: LessonCommit): Promise<{ branch: string; sha: string }>;
  /** Xoá branch của một lần chốt chưa đẩy được khi chưa ai dùng nó; không chắc thì giữ và trả false. */
  drop(r: { projectId: string; branch: string; sha: string }): Promise<boolean>;
  /** Project có remote để đẩy lên không. */
  hasRemote(projectId: string): Promise<boolean>;
  /** Đẩy branch; false = project không có remote. Đẩy lại commit đã đẩy thì không đổi gì. */
  push(r: { projectId: string; branch: string; sha: string }): Promise<boolean>;
  /** `again`: lần trước đã có thể tạo PR mà app chưa ghi lại được, nên tìm PR của commit này trước khi tạo. */
  openPr(r: { projectId: string; baseSha: string; branch: string; sha: string; title: string; body: string; again: boolean }): Promise<LessonPr>;
}

/** Mã băm nội dung các file của một commit memory (`memory_commits.content_hash`, R40). Thứ tự file không ảnh hưởng. */
export function filesHash(files: readonly { path: string; content: string }[]): string {
  const list = files.map((f) => [f.path, f.content]).sort(([a = ''], [b = '']) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash('sha256').update(JSON.stringify(list)).digest('hex');
}
