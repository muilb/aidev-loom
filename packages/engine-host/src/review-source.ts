// Phần đọc git của `ctx.review` (T-07-06, F07 R1, R1b): commit được review, diff cả session và diff từ lần review trước, file đối chiếu
// theo mẫu. Đọc ở đúng commit với `gitDir` đã ghim, không đọc thư mục làm việc (AC-07-14); file nhạy cảm chỉ còn tên, khoá đã che.
import { filesAt, type GitClient, readTextsAt, type SizedFile } from '@aidev/adapter-git';
import { type AbortSignalLike, type Db, redactSecrets, type ReviewGateway, WorkspaceInfoSchema } from '@aidev/contracts';
import { sensitiveRepoPath } from '@aidev/kernel';
import { mergeReviews, openReviewFindings } from '@aidev/service-findings';
import { contextGlob } from '@aidev/steps';
import { pinnedSession } from './policy.ts';
import { diffText, dropKeys } from './scope-diff.ts';

export type ReviewSource = Pick<ReviewGateway, 'target' | 'seen' | 'diff' | 'files'>;

/** Đọc mỗi lượt ngần này file: đủ ít để dừng sớm khi hết chỗ, đủ nhiều để không gọi git cho từng file. */
const BATCH = 20;

const redact = (text: string): string => redactSecrets(dropKeys(text));

type Files = Awaited<ReturnType<ReviewGateway['files']>>;

/**
 * File khớp `patterns` ở commit `sha`, theo thứ tự mẫu rồi thứ tự đường dẫn. Đưa nội dung vào tới khi đủ `maxChars`; file không vừa thì
 * chỉ có tên (không cắt giữa file) và nhường chỗ cho file nhỏ hơn phía sau. `chars` của file không đọc = số byte.
 */
export async function reviewFiles(git: GitClient, dir: string, sha: string, patterns: readonly string[], maxChars: number, signal?: AbortSignalLike): Promise<Files> {
  const globs = patterns.map(contextGlob);
  const rank = (path: string): number => globs.findIndex((g) => g(path));
  const read = signal ? { signal } : {};
  const found = (await filesAt(git, dir, sha, (p) => rank(p) >= 0, read)).map((f) => ({ f, at: rank(f.path) })).sort((a, b) => a.at - b.at).map((x) => x.f);
  const dropped = found.filter((f) => sensitiveRepoPath(f.path) !== null).map((f) => f.path);
  const open = found.filter((f) => sensitiveRepoPath(f.path) === null);
  const texts = new Map<SizedFile, string | null>();
  let room = maxChars;
  // Một ký tự (đơn vị UTF-16) dài tối đa 3 byte: lớn hơn thế thì chắc chắn không vừa, khỏi đọc.
  const mayFit = (f: SizedFile): boolean => f.bytes <= room * 3;
  for (let i = 0; i < open.length && room > 0; i += BATCH) {
    const batch = open.slice(i, i + BATCH).filter(mayFit);
    const got = await readTextsAt(git, dir, batch, read);
    batch.forEach((f, j) => {
      const text = got[j] ?? null;
      const safe = text === null ? null : redact(text);
      const fits = safe !== null && safe.length <= room;
      if (fits) room -= safe.length;
      texts.set(f, fits ? safe : null);
    });
  }
  return { files: open.map((f) => ({ path: f.path, text: texts.get(f) ?? null, chars: texts.get(f)?.length ?? f.bytes })), dropped };
}

/**
 * `round`: từ commit mà lần chạy trước của chính bước này đã xem tới HEAD, nên gồm mọi commit sửa ở giữa (sửa theo review, rồi sửa
 * tiếp vì test trượt). Chưa lần nào ghi lại commit, hoặc chưa có commit mới → `null`.
 */
export function reviewSource(db: Db, git: GitClient, at: { sessionId: string; stepRunId: string }): ReviewSource {
  const pinned = pinnedSession(db, git, at.sessionId);
  return {
    async target() {
      const p = pinned();
      const ws = db.prepare('SELECT workspace_json AS ws FROM sessions WHERE id = ?').get<{ ws: string }>(at.sessionId);
      const { baseSha } = WorkspaceInfoSchema.parse(JSON.parse(ws?.ws ?? 'null'));
      const checkedSha = (await p.git.out(p.dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
      // So cây file của hai commit: bằng nhau nghĩa là không file nào khác, kể cả file nhạy cảm và file nhị phân (R1e).
      const trees = (await p.git.out(p.dir, ['rev-parse', `${baseSha}^{tree}`, `${checkedSha}^{tree}`])).trim().split(/\s+/);
      const prev = db.prepare(
        `SELECT p.checked_sha AS sha FROM step_runs p JOIN step_runs r ON r.session_id = p.session_id AND r.step_id = p.step_id
          WHERE r.id = ? AND p.rowid < r.rowid AND p.checked_sha IS NOT NULL ORDER BY p.rowid DESC LIMIT 1`,
      ).get<{ sha: string }>(at.stepRunId);
      return { checkedSha, baseSha, changed: trees[0] !== trees[1], round: prev === undefined || prev.sha === checkedSha ? null : { from: prev.sha, to: checkedSha } };
    },
    // Chỉ lần chạy có lượt agent xong mới ghi `changes`; lần lỗi giữa chừng không làm mất phần chưa xem.
    seen: () => db.prepare(
      `SELECT json_extract(p.output_json, '$.changes.to') AS sha FROM step_runs p JOIN step_runs r ON r.session_id = p.session_id AND r.step_id = p.step_id
        WHERE r.id = ? AND p.rowid < r.rowid AND json_extract(p.output_json, '$.changes.to') IS NOT NULL ORDER BY p.rowid DESC LIMIT 1`,
    ).get<{ sha: string }>(at.stepRunId)?.sha ?? null,
    async diff(from, to, maxChars, signal) {
      const p = pinned();
      const { text, truncated, unseen } = await diffText(p.git, p.dir, from, to, { maxChars, ...(signal ? { signal } : {}) });
      return { text: redactSecrets(text), truncated, ...(unseen && { unseen: { ...unseen, files: unseen.files.map((f) => redactSecrets(f).slice(0, 1024)) } }) };
    },
    async files(sha, patterns, maxChars, signal) {
      const p = pinned();
      return reviewFiles(p.git, p.dir, sha, patterns, maxChars, signal);
    },
  };
}

/** `ctx.review.open`: chỉ đọc DB nên có cả khi máy không có git. */
export const openFindings = (db: Db, at: { sessionId: string; stepRunId: string }): ReviewGateway['open'] => () =>
  openReviewFindings(db, at.sessionId, db.prepare('SELECT step_id AS id FROM step_runs WHERE id = ?').get<{ id: string }>(at.stepRunId)?.id ?? '');

/** `ctx.review` của một step run (T-07-09): phần đọc git ở trên, finding còn mở và phép gộp của `service-findings`. */
export function reviewGateway(db: Db, git: GitClient, at: { sessionId: string; stepRunId: string }): ReviewGateway {
  return {
    ...reviewSource(db, git, at),
    open: openFindings(db, at),
    merge: (reports, threshold, same) => mergeReviews(db, at.sessionId, reports, threshold, same),
  };
}
