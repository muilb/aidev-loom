// Diff đã commit của session cho điểm `approval.scope_drift` (T-14-10, F14 R13, F09 R10): danh sách file + patch, đọc bằng
// `adapters/git` với `gitDir` đã ghim. File nhạy cảm (02 §7.3) chỉ có tên, không có nội dung. Che secret theo mẫu, khung dữ liệu
// và trần `maxStateChars` do `service-decisions` làm sau; ở đây chỉ chặn trước những gì bộ che đó không nhận ra (khoá PEM).
import { type GitClient, rangePatch, type RawDiffEntry, readDiff } from '@aidev/adapter-git';
import { BUILTIN_SENSITIVE_PATTERNS, type Db, DECISION_STATE_CHARS, REDACTED } from '@aidev/contracts';
import type { ScopeDiffPort } from '@aidev/steps';
import { pinnedSession } from './policy.ts';

/** Đọc diff quá lâu → bỏ gợi ý, thẻ duyệt không chờ thêm. */
export const SCOPE_DIFF_TIMEOUT_MS = 5000;
const MAX_LISTED = 200;
/** File đổi nhiều dòng hơn (lockfile, file sinh) chỉ có tên và số dòng. */
const MAX_FILE_LINES = 2000;
/** Dòng lệnh Windows tối đa 32 767 ký tự. */
const MAX_ARG_CHARS = 20_000;
/** Trần thật áp ở `buildState`; đây chỉ để không chuyển nhiều MB. */
const MAX_CHARS = 2 * DECISION_STATE_CHARS.max;

const escapeRe = (s: string): string => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
/** `~/.ssh/**`, `~/.npmrc`, `**\/.env*`… → mẫu khớp ở mọi độ sâu trong repo (chặt hơn guard: guard chỉ xét ở home). */
const SENSITIVE = BUILTIN_SENSITIVE_PATTERNS.filter((p) => !p.startsWith('<')).flatMap((p) => p.replace(/^[^/]+\//, '').split('|')).map((p) => {
  const tree = p.endsWith('/**');
  const body = escapeRe(tree ? p.slice(0, -3) : p).replace(/\*/g, '[^/]*');
  return new RegExp(`(?:^|/)${body}(?:/|$)`, 'i');
});
export const isSensitivePath = (path: string): boolean => SENSITIVE.some((re) => re.test(path));

/** Khoá PEM: `redactSecrets` không có mẫu này. Hunk có thể không chứa dòng BEGIN nên dòng base64 dài cũng bị che. */
const dropKeys = (s: string): string =>
  s.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, REDACTED).replace(/^([+\- ]\s*)[A-Za-z0-9+/=]{60,}\s*$/gm, `$1${REDACTED}`);

const hidden = (e: RawDiffEntry): boolean => isSensitivePath(e.path) || (e.oldPath !== null && isSensitivePath(e.oldPath));
const GITLINK = '160000';
const readable = (e: RawDiffEntry): boolean =>
  !hidden(e) && e.added !== null && e.deleted !== null && e.added + e.deleted <= MAX_FILE_LINES && e.oldMode !== GITLINK && e.newMode !== GITLINK;

function line(e: RawDiffEntry): string {
  const name = e.oldPath === null ? e.path : `${e.oldPath} -> ${e.path}`;
  const size = e.added === null || e.deleted === null ? 'binary' : `+${e.added} -${e.deleted}`;
  return `${e.status} ${name} (${size})${readable(e) ? '' : ' [content not shown]'}`;
}

/** Cắt ở cuối dòng để không cắt đôi một khoá trước khi bộ che chạy. */
const cap = (s: string): string => (s.length <= MAX_CHARS ? s : s.slice(0, s.lastIndexOf('\n', MAX_CHARS)));

/** Văn bản diff `from..to`; rỗng = không có gì đổi. */
export async function scopeDiffText(git: GitClient, dir: string, from: string, to: string, signal: AbortSignal): Promise<string> {
  const entries = await readDiff(git, dir, from, to, { signal });
  if (entries.length === 0) return '';
  const more = entries.length > MAX_LISTED ? `\n… +${entries.length - MAX_LISTED} files` : '';
  const list = entries.slice(0, MAX_LISTED).map(line).join('\n') + more;
  const show: string[] = [];
  // Loại trừ cả đường dẫn nhạy cảm: file `x` bị xoá rồi thành thư mục `x/` thì đường dẫn `x` khớp luôn `x/.env`.
  const hide = entries.filter(hidden).flatMap((e) => [e.path, ...(e.oldPath === null ? [] : [e.oldPath])]);
  let room = MAX_ARG_CHARS - hide.reduce((n, p) => n + p.length + 24, 0);
  for (const e of entries.slice(0, MAX_LISTED).filter(readable)) {
    const paths = [e.path, ...(e.oldPath === null ? [] : [e.oldPath])];
    room -= paths.reduce((n, p) => n + p.length + 24, 0);
    if (room < 0) break;
    show.push(...paths);
  }
  const patch = show.length > 0 ? await rangePatch(git, dir, { from, to }, { show, hide }, { signal }) : null;
  return cap(dropKeys(patch ? `${list}\n\n${patch}` : list));
}

export function scopeDiffPort(db: Db, git: GitClient, sessionId: string): ScopeDiffPort {
  const pinned = pinnedSession(db, git, sessionId);
  return (from, to, signal) => {
    const p = pinned();
    return scopeDiffText(p.git, p.dir, from, to, AbortSignal.any([signal, AbortSignal.timeout(SCOPE_DIFF_TIMEOUT_MS)]));
  };
}
