// Dấu `<worktree>.creating` của một lần tạo worktree (F10 R1, T-10-21), và gỡ bản ghi git mà lần tạo đó bỏ dở (T-10-49).
import fs from 'node:fs';
import path from 'node:path';
import { pathKey } from '@aidev/adapter-process';
import { isFullSha } from './git.ts';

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

/** Các lần tạo dở của `repo` trong `dir`, từ dấu ghi đủ và đúng tên thư mục. `startedAt` = lúc bắt đầu tạo. */
export function halfWorktreesIn(dir: string, repo: string): (HalfWorktree & { startedAt: number })[] {
  if (!fs.existsSync(dir)) return [];
  return markedIn(dir, repo).flatMap((at) => {
    const { sessionId, branch, startSha } = markAt(at) ?? {};
    if (sessionId !== path.basename(at) || typeof branch !== 'string' || typeof startSha !== 'string' || !isFullSha(startSha)) return [];
    return [{ repo, path: at, sessionId, branch, startSha, startedAt: Math.trunc(fs.statSync(markOf(at)).mtimeMs) }];
  });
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

/** Bản ghi `commondir` rỗng có phải của một lần tạo còn dấu trong đúng repo này không. */
function isOurs(common: string, link: string): boolean {
  if (!path.isAbsolute(link) || path.basename(link) !== '.git') return false;
  const mark = markAt(path.dirname(link));
  return mark !== null && pathKey(commonDirOf(mark.repo)) === pathKey(fs.realpathSync.native(common));
}

/** Bản ghi mới hơn chừng này có thể là của một git ở tiến trình khác đang ghi. */
const RECENT_MS = 60_000;
/** Giờ ghi ở tương lai (đồng hồ máy vừa bị lùi) thì không biết ghi lúc nào, coi là cũ; chừa sai số làm tròn của hệ thống file. */
const CLOCK_SLACK_MS = 1_000;

function isRecent(file: string): boolean {
  const age = Date.now() - fs.statSync(file).mtimeMs;
  return age > -CLOCK_SLACK_MS && age < RECENT_MS;
}

/** Bản ghi `commondir` rỗng còn lại trong repo. */
export interface HalfRecord {
  /** Thư mục bản ghi, đường dẫn đủ. */
  dir: string;
  /** Vừa ghi xong: có thể git khác đang tạo worktree, chờ một lát là hết. */
  recent: boolean;
}

/** Khoá do `git worktree lock` đặt; lúc tạo worktree git tự đặt khoá có chữ này rồi bỏ khi xong. */
const lockedByUser = (record: string): boolean => ![null, 'initializing'].includes(readAdmin(path.join(record, 'locked')));

/**
 * Git bị ngắt lúc đang ghi `commondir` thì từ đó `fetch`, `worktree list/add/remove` lỗi với cả repo, và `worktree prune` không gỡ giúp.
 * Gỡ các bản ghi đó trong `<common>/worktrees`, không đụng thư mục làm việc. Chỉ gọi khi đang giữ khoá của repo, nên không có lần tạo
 * nào của app đang chạy. `own` = worktree mà bên gọi biết chắc không còn ai tạo: gỡ ngay, không chờ hết {@link RECENT_MS}.
 * Người dùng đã khoá worktree thì không gỡ, kể cả `own`. Trả các bản ghi hỏng còn lại.
 */
export function dropHalfRecords(common: string, own?: string): HalfRecord[] {
  let names: string[];
  try {
    names = fs.readdirSync(path.join(common, 'worktrees'));
  } catch {
    return [];
  }
  return names.flatMap((name): HalfRecord[] => {
    const dir = path.join(common, 'worktrees', name);
    const file = path.join(dir, 'commondir');
    if (readAdmin(file) !== '') return [];
    // Git ghi `gitdir` trước `commondir`; `gitdir` cũng rỗng thì git tự bỏ qua bản ghi, không hỏng gì.
    const link = readAdmin(path.join(dir, 'gitdir'));
    if (!link) return [];
    try {
      const isOwn = own !== undefined && samePath(path.dirname(link), own);
      const recent = !isOwn && isRecent(file);
      if (recent || lockedByUser(dir) || !isOurs(common, link)) return [{ dir, recent }];
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      return [];
    } catch {
      return [{ dir, recent: false }];
    }
  });
}
