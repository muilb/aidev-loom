// PR đã có của một commit (F15 R39): app bị tắt giữa lúc tạo PR thì lần sau tìm lại, không tạo PR thứ hai. Đọc các ref mà host tự tạo cho mỗi PR
// bằng `git ls-remote`, nên không cần `gh` hay token của host. Chỉ đúng với commit mà không branch nào khác có.
import { type AbortSignalLike, type PrConfig, resolvePrHost, webUrlOf } from '@aidev/contracts';
import { type GitClient, NETWORK_TIMEOUT_MS } from './git.ts';

const PLACES = {
  github: { refs: 'refs/pull/*/head', link: 'pull' },
  gitlab: { refs: 'refs/merge-requests/*/head', link: '-/merge_requests' },
} as const;
/** Mỗi PR của repo một dòng khoảng 70 byte. */
const MAX_BYTES = 32 * 1024 * 1024;

/** Link PR mở từ đúng commit `sha`; null = chưa có, hoặc host không cho biết qua git. */
export async function existingPrOf(git: GitClient, r: { repo: string; sha: string; host?: PrConfig['host']; signal?: AbortSignalLike | undefined }): Promise<string | null> {
  const url = await git.out(r.repo, ['remote', 'get-url', 'origin'], { signal: r.signal });
  const host = resolvePrHost(r.host, url);
  const web = webUrlOf(url);
  if (web === null || (host !== 'github' && host !== 'gitlab')) return null;
  const { refs, link } = PLACES[host];
  const list = await git.out(r.repo, ['ls-remote', 'origin', refs], { signal: r.signal, timeoutMs: NETWORK_TIMEOUT_MS, maxOutputBytes: MAX_BYTES });
  const numbers = list.split('\n').flatMap((line) => {
    const [sha, ref = ''] = line.split('\t');
    const n = /\/(\d+)\/head$/.exec(ref)?.[1];
    return sha === r.sha && n !== undefined ? [Number(n)] : [];
  });
  return numbers.length === 0 ? null : `${web}/${link}/${Math.max(...numbers)}`;
}
