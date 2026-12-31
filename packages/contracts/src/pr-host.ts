// Loại host và link mở trang tạo PR (F10 R6b, R6c; T-10-24): hàm thuần, dùng chung cho `project.config` (hiện cách tạo PR) và bước
// `git.pr` (tạo link), để hai nơi không đoán khác nhau.
import type { PrConfig, PrHost } from './pr-config.ts';

const REPO_PATH = '([\\w.-]+(?:/[\\w.-]+)+)';
const REMOTES = [
  new RegExp(`^https://([a-z0-9.-]+(?::\\d+)?)/${REPO_PATH}$`, 'i'),
  // Cổng ssh không phải cổng web nên bỏ.
  new RegExp(`^ssh://(?:[\\w.-]+@)?([a-z0-9.-]+)(?::\\d+)?/${REPO_PATH}$`, 'i'),
  new RegExp(`^[\\w.-]+@([a-z0-9.-]+):${REPO_PATH}$`, 'i'),
];

/** `https://<host>/<owner>/<repo>` từ URL của `origin` (https hoặc ssh), đã bỏ thông tin đăng nhập; không suy được → null. */
export function webUrlOf(remoteUrl: string): string | null {
  const url = remoteUrl.trim().replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1').replace(/\/+$/, '').replace(/\.git$/i, '');
  const m = REMOTES.map((r) => r.exec(url)).find((x) => x !== null);
  return m ? `https://${m[1]}/${m[2]}` : null;
}

/** Link PR của GitHub: host, chủ, tên repo, số. */
export const PR_LINK = /^https:\/\/([^/?#@]+)\/([\w.-]+)\/([\w.-]+)\/pull\/(\d{1,9})\/?$/;

/** Hai link cùng một PR: so host, chủ, tên repo (GitHub không phân biệt hoa thường) và số, bỏ qua `/` ở cuối. Không phải link PR của GitHub thì so nguyên văn. */
export function samePr(a: string, b: string): boolean {
  const key = (url: string) => PR_LINK.exec(url)?.slice(1).join('/').toLowerCase();
  return a === b || (key(a) !== undefined && key(a) === key(b));
}

/**
 * Loại host đang áp. `auto` (hoặc không khai báo) đoán theo tên host: có nhãn `gitlab` hoặc `gitlab-…` → GitLab, `bitbucket.org`
 * → Bitbucket Cloud, còn lại → GitHub. Host tự dựng ở tên miền khác phải khai báo.
 */
export function resolvePrHost(declared: PrConfig['host'], remoteUrl: string): PrHost {
  if (declared !== undefined && declared !== 'auto') return declared;
  const name = /^https:\/\/([^/:]+)/.exec(webUrlOf(remoteUrl) ?? '')?.[1]?.toLowerCase() ?? '';
  if (name.split('.').some((label) => label === 'gitlab' || label.startsWith('gitlab-'))) return 'gitlab';
  return name === 'bitbucket.org' ? 'bitbucket' : 'github';
}

export interface PrLinkInput {
  host: PrHost;
  /** `pr.new_url`; chỉ dùng với `other`. */
  newUrl?: string | undefined;
  remoteUrl: string;
  baseBranch: string;
  branch: string;
}

const encodePath = (branch: string): string => branch.split('/').map(encodeURIComponent).join('/');

/** Link mở trang tạo PR; không dựng được (không suy ra trang web, `other` không có mẫu) → undefined. Không mang nội dung session. */
export function prLinkOf({ host, newUrl, remoteUrl, baseBranch, branch }: PrLinkInput): string | undefined {
  const web = webUrlOf(remoteUrl);
  const [from, to] = [encodeURIComponent(branch), encodeURIComponent(baseBranch)];
  if (host === 'other') {
    if (newUrl === undefined || (web === null && newUrl.includes('{web}'))) return undefined;
    // Một lượt: giá trị vừa thế không bị đọc lại như chỗ thế.
    const values: Record<string, string> = { web: web ?? '', base: to, branch: from };
    return newUrl.replace(/\{(web|base|branch)\}/g, (_all, name: string) => values[name] ?? '');
  }
  if (web === null) return undefined;
  switch (host) {
    case 'gitlab':
      return `${web}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${from}&merge_request%5Btarget_branch%5D=${to}`;
    case 'bitbucket':
      return `${web}/pull-requests/new?source=${from}&dest=${to}`;
    case 'github':
      return `${web}/compare/${encodePath(baseBranch)}...${encodePath(branch)}?expand=1`;
  }
}
