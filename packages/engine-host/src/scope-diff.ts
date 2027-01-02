// Diff đã commit của session cho điểm `approval.scope_drift` (T-14-10, F14 R13, F09 R10): danh sách file + patch, đọc bằng
// `adapters/git` với `gitDir` đã ghim. File nhạy cảm (02 §7.3) chỉ có tên, không có nội dung. Che secret theo mẫu, khung dữ liệu
// và trần `maxStateChars` do `service-decisions` làm sau; ở đây chỉ chặn trước những gì bộ che đó không nhận ra (khoá PEM).
import { type GitClient, type RangeDiff, type RawDiffEntry, withRangeDiff } from '@aidev/adapter-git';
import { type AbortSignalLike, type Db, DECISION_STATE_CHARS, REDACTED, type ReviewUnseen } from '@aidev/contracts';
import { sensitiveRepoPath } from '@aidev/kernel';
import { hideLfsPointers, type ScopeDiffPort } from '@aidev/steps';
import { unseenFiles } from './diff-unseen.ts';
import { pinnedSession } from './policy.ts';

/** Đọc diff quá lâu → bỏ gợi ý, thẻ duyệt không chờ thêm và nói rõ lý do; ghi một dòng nhật ký. */
export const SCOPE_DIFF_TIMEOUT_MS = 5000;
const MAX_LISTED = 200;
/** File đổi nhiều dòng hơn (lockfile, file sinh) chỉ có tên và số dòng. */
const MAX_FILE_LINES = 2000;
/** Dòng lệnh Windows tối đa 32 767 ký tự. */
const MAX_ARG_CHARS = 20_000;
/** Trần thật áp ở `buildState`; đây chỉ để không chuyển nhiều MB. */
const MAX_CHARS = 2 * DECISION_STATE_CHARS.max;

/** File mẫu không có khoá thật, nhưng diff không cần nội dung của chúng nên vẫn chỉ ghi tên. */
const SAMPLE = /(?:^|\/)\.env\.(?:example|sample|template)$/i;
export const isSensitivePath = (path: string): boolean => SAMPLE.test(path) || sensitiveRepoPath(path) !== null;

/** Khoá PEM: `redactSecrets` không có mẫu này. Hunk có thể không chứa dòng BEGIN nên dòng base64 dài cũng bị che. */
export const dropKeys = (s: string): string =>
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
const cap = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, Math.max(0, s.lastIndexOf('\n', max))));

/**
 * Văn bản diff `from..to`: danh sách file rồi patch; rỗng = không có gì đổi. `truncated`: có nội dung đáng lẽ hiện mà không vừa (file bị
 * giấu và file nhị phân thì không tính); `unseen`: các file đó. File ở LFS chỉ có câu báo (T-07-24). Chưa che khoá theo mẫu (`redactSecrets`).
 */
export async function diffText(git: GitClient, dir: string, from: string, to: string, o: { maxChars: number; signal?: AbortSignalLike }): Promise<{ text: string; truncated: boolean; unseen?: ReviewUnseen }> {
  return withRangeDiff(git, dir, { from, to }, o.signal ? { signal: o.signal } : {}, (diff) => textOf(diff, o.maxChars));
}

async function textOf({ entries, patch: read }: RangeDiff, maxChars: number): Promise<{ text: string; truncated: boolean; unseen?: ReviewUnseen }> {
  if (entries.length === 0) return { text: '', truncated: false };
  const more = entries.length > MAX_LISTED ? `\n… +${entries.length - MAX_LISTED} files` : '';
  const list = entries.slice(0, MAX_LISTED).map(line).join('\n') + more;
  const show: string[] = [];
  let truncated = entries.length > MAX_LISTED || entries.some((e) => !hidden(e) && (e.added ?? 0) + (e.deleted ?? 0) > MAX_FILE_LINES);
  // Loại trừ cả đường dẫn nhạy cảm: file `x` bị xoá rồi thành thư mục `x/` thì đường dẫn `x` khớp luôn `x/.env`.
  const hide = entries.filter(hidden).flatMap((e) => [e.path, ...(e.oldPath === null ? [] : [e.oldPath])]);
  let room = MAX_ARG_CHARS - hide.reduce((n, p) => n + p.length + 24, 0);
  for (const e of entries.slice(0, MAX_LISTED).filter(readable)) {
    const paths = [e.path, ...(e.oldPath === null ? [] : [e.oldPath])];
    room -= paths.reduce((n, p) => n + p.length + 24, 0);
    if (room < 0) {
      truncated = true;
      break;
    }
    show.push(...paths);
  }
  const patch = show.length > 0 ? await read({ show, hide }) : '';
  const text = dropKeys(patch ? `${list}\n\n${hideLfsPointers(patch)}` : list);
  const kept = cap(text, maxChars);
  if (!truncated && patch !== null && kept.length === text.length) return { text, truncated: false };
  const wanted = entries.filter((e) => !hidden(e) && e.added !== null && e.deleted !== null);
  const unseen = unseenFiles({ total: entries.length, wanted, shown: new Set(patch === null ? [] : show), text, kept: kept.length });
  return { text: kept, truncated: true, ...(unseen && { unseen }) };
}

export const scopeDiffText = async (git: GitClient, dir: string, from: string, to: string, signal: AbortSignal): Promise<string> =>
  (await diffText(git, dir, from, to, { maxChars: MAX_CHARS, signal })).text;

export interface ScopeDiffDeps {
  onError?: ((err: unknown) => void) | undefined;
  /** Câu trả lời của Jev có dùng được không; hỏi trước khi chạy git. */
  willAnswer(): boolean | Promise<boolean>;
  /** Gợi ý của Jev có lên thẻ không; không thì đọc quá hạn cũng không nói gì trên thẻ (T-09-20). */
  showsHint(): boolean | Promise<boolean>;
}

export function scopeDiffPort(db: Db, git: GitClient, sessionId: string, { onError, willAnswer, showsHint }: ScopeDiffDeps): ScopeDiffPort {
  const pinned = pinnedSession(db, git, sessionId);
  return async (from, to, signal) => {
    // Lỗi khi đọc cài đặt: không đọc diff, lần `ctx.decide.ask` kế tiếp cũng dừng và ghi là lỗi, không ghi là tắt (T-08-39).
    const on = await Promise.resolve().then(willAnswer).catch((err: unknown) => {
      // Bản ghi chỉ nói "lỗi". Log của app chỉ in `message`, nên nguyên nhân thật nằm ngay trong câu.
      onError?.(new Error(`scope-diff: session ${sessionId} không đọc được cài đặt Jev hay ràng buộc nhóm, bỏ gợi ý phạm vi: ${err instanceof Error ? err.message : String(err)}`, { cause: err }));
      return false;
    });
    if (!on) return null;
    const p = pinned();
    const late = AbortSignal.timeout(SCOPE_DIFF_TIMEOUT_MS);
    const since = performance.now();
    try {
      return await scopeDiffText(p.git, p.dir, from, to, AbortSignal.any([signal, late]));
    } catch (err) {
      if (!late.aborted || signal.aborted) throw err;
      // Không kèm lỗi gốc: câu của git có thể có tên file.
      onError?.(new Error(`scope-diff: session ${sessionId} đọc diff quá hạn, đã chờ ${Math.round(performance.now() - since)} ms, bỏ gợi ý phạm vi`));
      if (await Promise.resolve().then(showsHint).catch(() => false)) return { lateMs: SCOPE_DIFF_TIMEOUT_MS };
      throw err;
    }
  };
}
