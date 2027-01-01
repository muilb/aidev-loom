// Địa chỉ mà git thật sự dùng cho `origin` (F10 R6e, T-10-52): đã tính `pushurl`, `url.*.insteadOf`, `url.*.pushInsteadOf` của mọi file cấu hình.
// Session chỉ giữ bản băm, vì địa chỉ có thể kèm thông tin đăng nhập (như ảnh chụp cấu hình git, R2b).
import { createHash } from 'node:crypto';
import { repoKey } from '@aidev/contracts';
import type { GitClient, GitRunOptions } from './git.ts';

export interface OriginAddress {
  /** Ít nhất một; cái đầu là nơi lấy về. */
  fetch: string[];
  push: string[];
}

/** Bỏ `user:pass@` khỏi URL remote (INV-12). */
export function stripCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1');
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

/** Cùng một repo: so theo `repoKey` (https, ssh, có hay không `.git`, có hay không thông tin đăng nhập là như nhau); địa chỉ trên máy hay địa chỉ
 * không tách được thì phải giống hệt sau khi bỏ đăng nhập, trừ dấu `/` ở cuối. */
function sameRepo(a: string, b: string): boolean {
  const [ka, kb] = [repoKey(a), repoKey(b)];
  if (ka !== null || kb !== null) return ka === kb;
  const bare = (url: string): string => stripCredentials(url).replace(/[\\/]+$/, '');
  return bare(a) === bare(b);
}

/** Mọi nơi lấy về và đẩy lên của `origin` đều là repo `remote`. `remote` null = không có gì để so. Dùng khi project chưa ghi nhận `origin`. */
export function originIsRepo({ fetch, push }: { fetch: readonly string[]; push: readonly string[] }, remote: string | null): boolean {
  return remote !== null && [...fetch, ...push].every((url) => sameRepo(url, remote));
}

/** Địa chỉ `origin` app đã ghi nhận lúc thêm project: nơi lấy về và nơi đẩy lên sau `insteadOf`, `pushurl` (F10 R5), đã bỏ thông tin đăng nhập. */
export interface OriginRecord {
  fetch: readonly string[];
  push: readonly string[];
}

/** Mỗi nơi lấy về lúc này là một nơi lấy về đã ghi nhận, mỗi nơi đẩy lên là một nơi đẩy lên đã ghi nhận. Thêm một địa chỉ lạ, hay đổi nơi đẩy lên, thì không khớp. */
export function originMatches(at: { fetch: readonly string[]; push: readonly string[] }, kept: OriginRecord): boolean {
  const within = (now: readonly string[], known: readonly string[]) => now.length > 0 && now.every((url) => known.some((k) => sameRepo(url, k)));
  return within(at.fetch, kept.fetch) && within(at.push, kept.push);
}

/** Địa chỉ để ghi nhận: bỏ đăng nhập, bỏ trùng. */
export const originRecord = ({ fetch, push }: OriginAddress): OriginRecord => {
  const clean = (urls: readonly string[]) => [...new Set(urls.map(stripCredentials))];
  return { fetch: clean(fetch), push: clean(push) };
};

export const sameOrigin = (a: OriginAddress | null, b: OriginAddress | null): boolean => JSON.stringify([a?.fetch, a?.push]) === JSON.stringify([b?.fetch, b?.push]);

/** Băm để giữ cùng base của session; `baseSha` là muối nên hai session không so được với nhau. */
export const originHash = (baseSha: string, { fetch, push }: OriginAddress): string => createHash('sha256').update(JSON.stringify([baseSha, fetch, push])).digest('hex');
