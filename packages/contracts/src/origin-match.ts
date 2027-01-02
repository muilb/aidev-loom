// So địa chỉ `origin` (F10 R5): engine dùng khi kiểm trước khi đẩy, khi đọc sức khoẻ project, và màn hình dùng cùng luật.
import { z } from 'zod';
import { repoKey } from './board/repo-url.ts';

/** Nơi lấy về và nơi đẩy lên của `origin` sau `insteadOf`, `pushurl`, đã bỏ thông tin đăng nhập. */
export const OriginAddressesSchema = z.strictObject({
  fetch: z.array(z.string().min(1).max(2048)).min(1).max(8),
  push: z.array(z.string().min(1).max(2048)).min(1).max(8),
});
export type OriginAddresses = z.infer<typeof OriginAddressesSchema>;

interface At { fetch: readonly string[]; push: readonly string[] }

/**
 * Địa chỉ CodeCommit (`codecommit://profile@repo`, `codecommit::vùng://profile@repo`): phần trước `@` là tên profile AWS, không phải mật khẩu, và profile
 * khác có thể là tài khoản khác. Giữ nguyên khi ghi, khi so và khi hiện.
 */
export const keepsProfile = (url: string): boolean => /^codecommit(?:::[a-z0-9-]+)?:\/\/[\w.-]+@[^@/:?#\s]+$/i.test(url);

/** Bỏ `user:pass@` đứng ngay sau `scheme://`, trừ tên profile của CodeCommit. */
const bare = (url: string): string => (keepsProfile(url) ? url : url.replace(/^((?:[a-z][\w+.-]*::)?[a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1')).replace(/[\\/]+$/, '');

/**
 * Cùng một repo: so theo `repoKey` (https, ssh, có hay không `.git`, có hay không thông tin đăng nhập là như nhau). Địa chỉ trên máy hay địa chỉ không
 * tách được thì phải giống hệt sau khi bỏ đăng nhập đứng sau `scheme://` (CodeCommit: cả tên profile), trừ dấu `/` ở cuối.
 */
export function sameRepo(a: string, b: string): boolean {
  // `tên::vùng://…` có dáng `máy:đường` của git nhưng không phải: chỉ tách theo máy với địa chỉ không có `://`, hay có `https`, `http`, `ssh`.
  const key = (u: string) => (/:\/\//.test(u) && !/^(?:https?|ssh):\/\//i.test(u) ? null : repoKey(u));
  const [ka, kb] = [key(a), key(b)];
  if (ka !== null || kb !== null) return ka === kb;
  return a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '') || bare(a) === bare(b);
}

/** Mọi nơi lấy về và đẩy lên đều là repo `remote`. `remote` null = không có gì để so. Dùng khi project chưa ghi nhận `origin`. */
export const originIsRepo = ({ fetch, push }: At, remote: string | null): boolean => remote !== null && [...fetch, ...push].every((url) => sameRepo(url, remote));

/** Mỗi nơi lấy về lúc này là một nơi lấy về đã ghi nhận, mỗi nơi đẩy lên là một nơi đẩy lên đã ghi nhận. */
export function originMatches(at: At, kept: At): boolean {
  const within = (now: readonly string[], known: readonly string[]) => now.length > 0 && now.every((url) => known.some((k) => sameRepo(url, k)));
  return within(at.fetch, kept.fetch) && within(at.push, kept.push);
}
