// Một truy vấn GraphQL qua `gh` (F10 R11, R17): chỉ đọc. Dùng chung cho đọc góp ý (`pr-read.ts`) và đọc PR để bắt đầu session (`pr-source.ts`).
import type { AbortSignalLike, PrReadError, ProcessResult } from '@aidev/contracts';
import { type GhClient, ghOk } from './gh.ts';
import { NETWORK_TIMEOUT_MS } from './git.ts';

/** Link PR của GitHub: host, chủ, tên repo, số. */
export const PR_LINK = /^https:\/\/([^/?#@]+)\/([\w.-]+)\/([\w.-]+)\/pull\/(\d{1,9})\/?$/;

/** Hai link cùng một PR: so host, chủ, tên repo (GitHub không phân biệt hoa thường) và số, bỏ qua `/` ở cuối. Không phải link PR của GitHub thì so nguyên văn. */
export function samePr(a: string, b: string): boolean {
  const key = (url: string) => PR_LINK.exec(url)?.slice(1).join('/').toLowerCase();
  return a === b || (key(a) !== undefined && key(a) === key(b));
}

/** Lý do từ câu báo lỗi của `gh`. Hết lượt xét trước vì GitHub cũng trả 403. */
function errorOf(r: ProcessResult): PrReadError {
  const text = `${r.stderr}\n${r.stdout}`;
  if (r.outcome === 'spawn_error') return 'gh_missing';
  if (r.outcome === 'timeout') return 'offline';
  if (/rate.?limit/i.test(text)) return 'rate_limited';
  if (r.exitCode === 4 || /gh auth login|HTTP 401|bad credentials/i.test(text)) return 'not_logged_in';
  if (/HTTP 40[34]|NOT_FOUND|FORBIDDEN|could not resolve to a/i.test(text)) return 'no_access';
  if (/error connecting to|dial tcp|no such host|connection (?:refused|reset)|i\/o timeout|HTTP 50[234]/i.test(text)) return 'offline';
  return 'failed';
}

export interface GhQueryRequest {
  /** Thư mục project. */
  repo: string;
  host: string;
  query: string;
  variables: Readonly<Record<string, unknown>>;
  signal?: AbortSignalLike | undefined;
}

export async function ghQuery<T>(gh: GhClient | undefined, { repo, host, query, variables, signal }: GhQueryRequest): Promise<{ ok: true; data: T } | { ok: false; error: PrReadError }> {
  if (!gh) return { ok: false, error: 'gh_missing' };
  try {
    // Truy vấn đi qua stdin: có xuống dòng và dấu nháy, không an toàn trên dòng lệnh khi `gh` là file `.cmd`.
    const stdin = JSON.stringify({ query, variables });
    const r = await gh.run(repo, ['api', 'graphql', `--hostname=${host}`, '--input=-'], { stdin, timeoutMs: NETWORK_TIMEOUT_MS, ...(signal && { signal }) });
    return ghOk(r) ? { ok: true, data: (JSON.parse(r.stdout) as { data: T }).data } : { ok: false, error: errorOf(r) };
  } catch {
    return { ok: false, error: 'failed' };
  }
}
