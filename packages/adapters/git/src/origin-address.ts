// Địa chỉ mà git thật sự dùng cho `origin` (F10 R6e, T-10-52): đã tính `pushurl`, `url.*.insteadOf`, `url.*.pushInsteadOf` của mọi file cấu hình.
// Session chỉ giữ bản băm, vì địa chỉ có thể kèm thông tin đăng nhập (như ảnh chụp cấu hình git, R2b).
import { createHash } from 'node:crypto';
import { keepsProfile } from '@aidev/contracts';
import type { GitClient, GitRunOptions } from './git.ts';

export { originIsRepo, originMatches } from '@aidev/contracts';

export interface OriginAddress {
  /** Ít nhất một; cái đầu là nơi lấy về. */
  fetch: string[];
  push: string[];
}

/** Bỏ `user:pass@` khỏi URL remote (INV-12), kể cả dạng `tên::vùng://`; tên profile của CodeCommit giữ nguyên (`keepsProfile`). */
export function stripCredentials(url: string): string {
  if (keepsProfile(url)) return url;
  return url.replace(/^((?:[a-z][\w+.-]*::)?[a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1');
}

/** Null = repo không có `origin` hay `origin` không có địa chỉ (git trả lại chính cái tên), hoặc không đọc được. */
export async function readOrigin(git: GitClient, dir: string, opts: Pick<GitRunOptions, 'signal'> = {}): Promise<OriginAddress | null> {
  const urls = async (...how: string[]): Promise<string[]> =>
    (await git.run(dir, ['remote', 'get-url', '--all', ...how, 'origin'], { ...opts, okCodes: [0, 2, 128] })).stdout.split(/\r?\n/).filter((l) => l !== '');
  const at = { fetch: await urls(), push: await urls('--push') };
  return at.fetch.length > 0 && at.fetch[0] !== 'origin' && at.push.length > 0 ? at : null;
}

/** Địa chỉ để hiện cho người dùng: bỏ đăng nhập (giữ tên người dùng của ssh), tham số và phần sau `#`. Không tách chắc được → null. */
export function shownAddress(url: string): string | null {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return /:.*@/.test(url) ? null : url.slice(0, 2000);
  try {
    const u = new URL(url);
    const user = u.protocol === 'ssh:' && u.username !== '' ? `${u.username}@` : '';
    return `${u.protocol}//${user}${u.host}${u.pathname}`.slice(0, 2000);
  } catch {
    return null;
  }
}

/** Địa chỉ `origin` app đã ghi nhận lúc thêm project: nơi lấy về và nơi đẩy lên sau `insteadOf`, `pushurl` (F10 R5), đã bỏ thông tin đăng nhập. */
export interface OriginRecord {
  fetch: readonly string[];
  push: readonly string[];
}

/** Địa chỉ để ghi nhận: bỏ đăng nhập, bỏ trùng. */
export const originRecord = ({ fetch, push }: OriginAddress): OriginRecord => {
  const clean = (urls: readonly string[]) => [...new Set(urls.map(stripCredentials))];
  return { fetch: clean(fetch), push: clean(push) };
};

export const sameOrigin = (a: OriginAddress | null, b: OriginAddress | null): boolean => JSON.stringify([a?.fetch, a?.push]) === JSON.stringify([b?.fetch, b?.push]);

/** Băm để giữ cùng base của session; `baseSha` là muối nên hai session không so được với nhau. */
export const originHash = (baseSha: string, { fetch, push }: OriginAddress): string => createHash('sha256').update(JSON.stringify([baseSha, fetch, push])).digest('hex');
