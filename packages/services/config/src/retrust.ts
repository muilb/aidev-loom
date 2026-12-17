// Tin cậy lại (F12 R2b, INV-21; T-12-15): mỗi lần đọc commit cấu hình (fetch, trước `session.create`) so tập lệnh với
// tập đã tin cậy. Phần lưu trạng thái + event nằm ở `service-project` (chủ bản ghi project); ở đây chỉ phép so và diff.
// Session đang chạy theo snapshot của nó, không bị đọc lại ở đây.
import type { TrustCommand, TrustDiff, TrustInfo } from '@aidev/contracts';
import type { ConfigGitPort, TrustLastCommit } from './git-port.ts';
import { type TrustReview, trustDiff } from './trust-commands.ts';

/** Phần đã lưu của project mà phép so cần. */
export interface TrustRecord {
  trustedCommandsHash: string | null;
  trustedCommands: readonly TrustCommand[];
  /** Hash ở lần đọc trước (để không báo `trust_required` lặp lại cho cùng một tập lệnh). */
  currentCommandsHash: string | null;
}

export interface RetrustResult {
  /** Đã tin cậy trước đó và tập lệnh ở commit cấu hình khác → `needs_retrust`. */
  needsRetrust: boolean;
  /** Lần đọc này mới chuyển sang khác tập đã tin cậy → ghi event `trust_required` với `diff` (cùng transaction với state). */
  diff: TrustDiff | null;
}

/** So tập lệnh vừa đọc với tập đã tin cậy (F12 R2b). Chưa từng tin cậy (`untrusted`) không phải "tin cậy lại". */
export function retrust(projectId: string, rec: TrustRecord, review: Pick<TrustReview, 'commands' | 'commandsHash'>): RetrustResult {
  if (rec.trustedCommandsHash === null) return { needsRetrust: false, diff: null };
  const needsRetrust = review.commandsHash !== rec.trustedCommandsHash;
  const changedSinceLastRead = review.commandsHash !== rec.currentCommandsHash;
  return { needsRetrust, diff: needsRetrust && changedSinceLastRead ? trustDiff(projectId, rec.trustedCommands, review.commands) : null };
}

type InfoDiff = NonNullable<TrustInfo['diff']>;

/**
 * `project.trustInfo.diff` (F12 R2b): thêm / đổi / bỏ, mỗi mục kèm file và commit gần nhất đổi file đó (`git log -1`).
 * Mỗi file chỉ hỏi git một lần. Git không trả được commit (lỗi git, sha lạ) → dùng chính commit cấu hình, tác giả rỗng,
 * để màn tin cậy lại vẫn hiện diff (contract bắt buộc có `lastCommit`). Repo nông: git không lỗi mà trả commit ranh giới
 * (commit cũ nhất còn tải về), có thể không phải commit thật sự đổi file — chấp nhận, vì đó vẫn là commit có file ấy.
 */
export async function trustInfoDiff(git: Pick<ConfigGitPort, 'lastCommit'>, root: string, configSha: string, diff: TrustDiff): Promise<InfoDiff> {
  const cache = new Map<string, Promise<TrustLastCommit>>();
  const lastOf = (file: string): Promise<TrustLastCommit> => {
    let p = cache.get(file);
    if (!p) {
      p = git.lastCommit(root, configSha, file).then((c) => c ?? { sha: configSha, author: '' }, () => ({ sha: configSha, author: '' }));
      cache.set(file, p);
    }
    return p;
  };
  const [added, changed, removed] = await Promise.all([
    Promise.all(diff.added.map(async (c) => ({ ...c, lastCommit: await lastOf(c.file) }))),
    Promise.all(diff.changed.map(async (c) => ({ ...c, lastCommit: await lastOf(c.after.file) }))),
    Promise.all(diff.removed.map(async (c) => ({ ...c, lastCommit: await lastOf(c.file) }))),
  ]);
  return { added, changed, removed };
}
