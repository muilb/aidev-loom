// Dấu `<worktree>.creating` của một lần tạo worktree (F10 R1, T-10-21), và gỡ bản ghi git mà lần tạo đó bỏ dở (T-10-49).
import fs from 'node:fs';
import path from 'node:path';
import { pathKey } from '@aidev/adapter-process';

export interface HalfWorktree {
  repo: string;
  /** `<AIDEV_HOME>/worktrees/<sessionId>`. */
  path: string;
  sessionId: string;
  branch: string;
  startSha: string;
}

/** `sessionId` không chứa dấu chấm nên dấu không bao giờ trùng tên một worktree. */
const MARK = '.creating';
const markOf = (worktree: string): string => `${worktree}${MARK}`;

/** Dấu phải nằm trên đĩa trước khi git bắt đầu ghi. */
export const markCreating = (h: HalfWorktree): Promise<void> => fs.promises.writeFile(markOf(h.path), JSON.stringify(h), { flush: true });

/** Không xoá được thì ném: agent không được chạy khi còn dấu. */
export const clearCreating = (worktree: string): Promise<void> => fs.promises.rm(markOf(worktree), { force: true, maxRetries: 10, retryDelay: 100 });

const samePath = (a: unknown, b: string): boolean => typeof a === 'string' && pathKey(a) === pathKey(b);

/** Dấu đặt cho đúng `worktree`; không có, ghi dở hay ghi đường dẫn khác → `null`. */
export function markAt(worktree: string): (Partial<HalfWorktree> & { repo: string }) | null {
  try {
    const raw = JSON.parse(fs.readFileSync(markOf(worktree), 'utf8')) as Partial<HalfWorktree> | null;
    return raw && typeof raw.repo === 'string' && samePath(raw.path, worktree) ? { ...raw, repo: raw.repo } : null;
  } catch {
    return null;
  }
}

/** Các worktree trong thư mục `dir` còn dấu của `repo`. */
export function markedIn(dir: string, repo: string): string[] {
  return fs.readdirSync(dir).filter((n) => n.endsWith(MARK)).map((n) => path.join(dir, n.slice(0, -MARK.length))).filter((p) => samePath(repo, markAt(p)?.repo ?? ''));
}

/** Dấu của đúng session, repo, thư mục và commit này; lệch một phần → `null`, coi như không có dấu. */
export function readCreating(want: Omit<HalfWorktree, 'branch'>): HalfWorktree | null {
  const raw = markAt(want.path);
  if (!raw || typeof raw.branch !== 'string' || raw.sessionId !== want.sessionId || raw.startSha !== want.startSha) return null;
  return samePath(raw.repo, want.repo) ? { ...want, branch: raw.branch } : null;
}

/** Nội dung một file quản lý ngắn của git; git bị ngắt lúc ghi thì rỗng, máy mất điện thì có thể toàn byte 0. Không có → `null`. */
function readAdmin(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8').replaceAll('\0', '').trim();
  } catch {
    return null;
  }
}

/** Thư mục `.git` chung của `repo` (repo chính hay một worktree của nó), đọc file chứ không chạy git. */
function commonDirOf(repo: string): string {
  const dot = path.join(repo, '.git');
  if (fs.lstatSync(dot).isDirectory()) return fs.realpathSync.native(dot);
  const gitDir = path.resolve(repo, (readAdmin(dot) ?? '').replace(/^gitdir:\s*/, ''));
  return fs.realpathSync.native(path.resolve(gitDir, readAdmin(path.join(gitDir, 'commondir')) || '.'));
}

/** Bản ghi có `commondir` rỗng, và là của một lần tạo còn dấu trong đúng repo này. */
function isOurHalfRecord(common: string, record: string): boolean {
  if (readAdmin(path.join(record, 'commondir')) !== '') return false;
  // Git ghi `gitdir` trước `commondir`. Không đọc ra đường dẫn thì không biết của ai: để nguyên.
  const link = readAdmin(path.join(record, 'gitdir'));
  if (!link || !path.isAbsolute(link) || path.basename(link) !== '.git') return false;
  const mark = markAt(path.dirname(link));
  return mark !== null && pathKey(commonDirOf(mark.repo)) === pathKey(fs.realpathSync.native(common));
}

/**
 * Git bị ngắt lúc đang ghi `commondir` thì từ đó `fetch`, `worktree list/add/remove` lỗi với cả repo, và `worktree prune` không gỡ giúp.
 * Gỡ các bản ghi đó trong `<common>/worktrees`, không đụng thư mục làm việc. Chỉ gọi khi đang giữ khoá của repo, nên không có lần tạo
 * nào của app đang chạy. Lỗi thì để nguyên cho lần sau.
 */
export function dropHalfRecords(common: string): void {
  let names: string[];
  try {
    names = fs.readdirSync(path.join(common, 'worktrees'));
  } catch {
    return;
  }
  for (const name of names) {
    const record = path.join(common, 'worktrees', name);
    try {
      if (isOurHalfRecord(common, record)) fs.rmSync(record, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Bản ghi khác vẫn phải kiểm.
    }
  }
}
