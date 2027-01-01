// Địa chỉ mà git thật sự dùng cho `origin` (F10 R6e, T-10-52): đã tính `pushurl`, `url.*.insteadOf`, `url.*.pushInsteadOf` của mọi file cấu hình.
// Session chỉ giữ bản băm, vì địa chỉ có thể kèm thông tin đăng nhập (như ảnh chụp cấu hình git, R2b).
import { createHash } from 'node:crypto';
import type { GitClient, GitRunOptions } from './git.ts';

export interface OriginAddress {
  /** Ít nhất một; cái đầu là nơi lấy về. */
  fetch: string[];
  push: string[];
}

/** Null = repo không có `origin` hay `origin` không có địa chỉ (git trả lại chính cái tên), hoặc không đọc được. */
export async function readOrigin(git: GitClient, dir: string, opts: Pick<GitRunOptions, 'signal'> = {}): Promise<OriginAddress | null> {
  const urls = async (...how: string[]): Promise<string[]> =>
    (await git.run(dir, ['remote', 'get-url', '--all', ...how, 'origin'], { ...opts, okCodes: [0, 2, 128] })).stdout.split(/\r?\n/).filter((l) => l !== '');
  const at = { fetch: await urls(), push: await urls('--push') };
  return at.fetch.length > 0 && at.fetch[0] !== 'origin' && at.push.length > 0 ? at : null;
}

export const sameOrigin = (a: OriginAddress | null, b: OriginAddress | null): boolean => JSON.stringify([a?.fetch, a?.push]) === JSON.stringify([b?.fetch, b?.push]);

/** Băm để giữ cùng base của session; `baseSha` là muối nên hai session không so được với nhau. */
export const originHash = (baseSha: string, { fetch, push }: OriginAddress): string => createHash('sha256').update(JSON.stringify([baseSha, fetch, push])).digest('hex');
