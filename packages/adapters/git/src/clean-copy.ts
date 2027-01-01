// Bản sạch của một commit cho lệnh tạo PR có nhận biến môi trường (F10 R6e, T-10-52): một kho git riêng, tạm, chỉ có đúng commit đó. Không
// phải worktree, vì worktree dùng chung hook và `.git/config` với repo của dev. Object đi qua `fetch` nên git tính lại mã băm: object bị sửa
// trong kho gốc thì bản sạch không dựng được. File git bỏ qua, submodule và nội dung LFS không có ở đây.
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { canonicalPath, pathKey } from '@aidev/adapter-process';
import { assertFullSha, type GitClient, WorkspaceError } from './git.ts';
import { type OriginAddress, readOrigin, sameOrigin } from './origin-address.ts';

const PREFIX = 'pr-';
/** Checkout cả cây của repo lớn. */
const TIMEOUT_MS = 300_000;

export interface CleanCopyRequest {
  /** Thư mục git chung của repo. */
  commonDir: string;
  sha: string;
  /** Nơi đặt các bản sạch; app giữ riêng thư mục này. */
  parent: string;
  /** Tên branch của bản sạch: như branch của session, để công cụ đọc branch hiện tại vẫn đúng tên. */
  branch: string;
  baseBranch: string;
  /** Remote duy nhất của bản sạch là `origin` với đúng địa chỉ này, vì công cụ của host đọc nó để biết project và máy chủ. */
  origin: OriginAddress;
  signal?: AbortSignalLike | undefined;
}

/** Bản sạch đang dùng; cái khác trong `parent` là đồ sót của lần engine bị tắt ngang. */
const inUse = new Set<string>();

/** File vừa dùng có thể còn bị giữ một lúc nên thử lại; vẫn không được thì lần sau dọn nốt. */
const remove = (dir: string): Promise<void> => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);

async function sweep(parent: string): Promise<void> {
  const left = fs.readdirSync(parent).filter((n) => n.startsWith(PREFIX)).map((n) => path.join(parent, n));
  await Promise.all(left.filter((d) => !inUse.has(pathKey(d))).map(remove));
}

/** Cấu hình git chung của máy làm bản sạch có địa chỉ khác, hoặc thêm một remote có địa chỉ. */
export class CleanCopyRemoteError extends WorkspaceError {
  constructor(what: string) {
    super('git_failed', `Cấu hình git của máy ${what}`);
  }
}

/** Remote khác `origin` mà có địa chỉ. Khoá khác của remote (`fetch`, `prune`…) ở cấu hình chung thì không sao. */
async function otherRemotes(git: GitClient, dir: string, signal: CleanCopyRequest['signal']): Promise<boolean> {
  const { stdout } = await git.run(dir, ['config', '--name-only', '--get-regexp', '^remote\\..*\\.(url|pushurl)$'], { signal, okCodes: [0, 1] });
  return stdout.split(/\r?\n/).some((key) => key !== '' && !/^remote\.origin\.(url|pushurl)$/.test(key));
}

/** Ghi rõ cả nơi đẩy lên, rồi kiểm lại: cấu hình chung của máy vẫn áp vào đây. */
async function setOrigin(git: GitClient, dir: string, { origin, signal }: CleanCopyRequest): Promise<void> {
  const [first = '', ...more] = origin.fetch;
  await git.run(dir, ['remote', 'add', '--', 'origin', first], { signal });
  for (const url of more) await git.run(dir, ['remote', 'set-url', '--add', '--', 'origin', url], { signal });
  for (const url of origin.push) await git.run(dir, ['remote', 'set-url', '--add', '--push', '--', 'origin', url], { signal });
  if (!sameOrigin(origin, await readOrigin(git, dir, { signal }))) throw new CleanCopyRemoteError('đổi địa chỉ `origin` của bản sạch');
  if (await otherRemotes(git, dir, signal)) throw new CleanCopyRemoteError('thêm remote vào bản sạch');
}

async function fill(git: GitClient, dir: string, r: CleanCopyRequest): Promise<void> {
  const opts = { signal: r.signal, timeoutMs: TIMEOUT_MS };
  // `--template=` rỗng: không chép hook mẫu của máy.
  await git.run(dir, ['init', '-q', '--template=', ...(r.sha.length === 64 ? ['--object-format=sha256'] : []), '-b', r.branch], opts);
  await setOrigin(git, dir, r);
  // Giao thức 2: xin được đúng một commit dù nó không nằm ở đầu branch nào.
  await git.run(dir, ['-c', 'protocol.version=2', 'fetch', '-q', '--no-tags', '--depth=1', '--', r.commonDir, `+${r.sha}:refs/remotes/origin/${r.baseBranch}`], opts);
  await git.run(dir, ['checkout', '-q', '--no-track', '-B', r.branch, r.sha], { ...opts, env: { GIT_LFS_SKIP_SMUDGE: '1' } });
}

/** Dựng bản sạch, gọi `fn` với thư mục của nó, rồi xoá. Không dựng được → ném lỗi, `fn` không được gọi. */
export async function withCleanCopy<T>(git: GitClient, r: CleanCopyRequest, fn: (dir: string) => Promise<T>): Promise<T> {
  assertFullSha(r.sha);
  fs.mkdirSync(r.parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(r.parent, PREFIX));
  const key = pathKey(dir);
  inUse.add(key);
  try {
    await sweep(r.parent);
    await fill(git, dir, r);
    return await fn(canonicalPath(dir));
  } finally {
    await remove(dir);
    inUse.delete(key);
  }
}
