// Đọc và ghi mô tả của một PR trên GitHub bằng `gh api` (F10 R8b; T-10-43). Nội dung đi qua JSON ở stdin nên giữ nguyên từng byte.
import { type GhClient, ghOk } from './gh.ts';
import { NETWORK_TIMEOUT_MS } from './git.ts';

const PR_URL = /^https:\/\/([\w.-]+)\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/;
export const isPrUrl = (url: string): boolean => PR_URL.test(url);

export interface PrBodyPort {
  read(cwd: string, prUrl: string): Promise<string>;
  write(cwd: string, prUrl: string, body: string): Promise<void>;
}

export function prBodyPort(gh: GhClient | undefined): PrBodyPort {
  const call = async (cwd: string, prUrl: string, args: readonly string[], stdin?: string): Promise<string> => {
    const [, host, owner, repo, number] = PR_URL.exec(prUrl) ?? [];
    if (!gh || host === undefined) throw new Error('không có gh, hoặc link không phải PR của GitHub');
    const r = await gh.run(cwd, ['api', `repos/${owner}/${repo}/pulls/${number}`, `--hostname=${host}`, ...args], { timeoutMs: NETWORK_TIMEOUT_MS, ...(stdin !== undefined && { stdin }) });
    if (!ghOk(r) || r.truncated) throw new Error('gh api lỗi khi đọc hoặc ghi mô tả PR');
    return r.stdout;
  };
  return {
    async read(cwd, prUrl) {
      const { body } = JSON.parse(await call(cwd, prUrl, ['--jq={body}'])) as { body?: unknown };
      // PR không có mô tả thì GitHub trả `null`; vắng hẳn trường này thì không được coi là trống rồi ghi đè.
      if (body !== null && typeof body !== 'string') throw new Error('không đọc được mô tả PR');
      return body ?? '';
    },
    async write(cwd, prUrl, body) {
      await call(cwd, prUrl, ['--method=PATCH', '--input=-', '--silent'], JSON.stringify({ body }));
    },
  };
}
