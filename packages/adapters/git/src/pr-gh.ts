// Tạo PR bằng `gh` (F10 R6 cách 2): `gh pr create`, body qua stdin, label `aidev` nếu repo đã có; PR đang mở từ branch này thì dùng lại.
import { ghOk, type GhClient } from './gh.ts';

export const AIDEV_LABEL = 'aidev';

export interface PrDraft {
  worktree: string;
  branch: string;
  baseBranch: string;
  title: string;
  body: string;
}

async function hasLabel(gh: GhClient, cwd: string): Promise<boolean> {
  const r = await gh.run(cwd, ['label', 'list', '--search', AIDEV_LABEL, '--limit', '100', '--json', 'name', '--jq', '.[].name']);
  return ghOk(r) && r.stdout.split('\n').some((l) => l.trim() === AIDEV_LABEL);
}

/**
 * `gh pr create`; PR đã mở từ branch này → link PR đó; mọi lỗi khác (exit khác 0, không chạy được `gh`, đối số `.cmd` không an toàn…) → null để rơi xuống
 * link compare: `gh` hỏng không làm fail bước (plan F10 §6).
 */
export async function ghCreate(gh: GhClient, req: PrDraft, baseOnRemote: boolean): Promise<string | null> {
  try {
    const args = ['pr', 'create', `--head=${req.branch}`, `--title=${req.title}`, '--body-file=-'];
    if (baseOnRemote) args.push(`--base=${req.baseBranch}`);
    if (await hasLabel(gh, req.worktree)) args.push(`--label=${AIDEV_LABEL}`);
    const r = await gh.run(req.worktree, args, { stdin: req.body, timeoutMs: 120_000 });
    const url = r.stdout.trim().split('\n').pop()?.trim() ?? '';
    if (ghOk(r) && HTTPS_URL.test(url)) return url;
    return await existingPr(gh, req);
  } catch {
    return null;
  }
}

const HTTPS_URL = /^https:\/\/\S+$/;

/**
 * PR đang mở từ branch này (chạy lại bước khi PR đã có: `gh pr create` báo "already exists" và exit khác 0 — review
 * #247 nit 1). Đọc qua `gh pr list` thay vì phân tích câu báo lỗi (đổi theo phiên bản `gh`); bỏ PR từ fork.
 */
async function existingPr(gh: GhClient, req: PrDraft): Promise<string | null> {
  const args = ['pr', 'list', `--head=${req.branch}`, '--state', 'open', '--limit', '10', '--json', 'url,headRefName,isCrossRepository'];
  const r = await gh.run(req.worktree, args, { timeoutMs: 60_000 });
  if (!ghOk(r)) return null;
  const rows: unknown = JSON.parse(r.stdout);
  if (!Array.isArray(rows)) return null;
  const hit = (rows as { url?: unknown; headRefName?: unknown; isCrossRepository?: unknown }[]).find(
    (p) => p.isCrossRepository === false && p.headRefName === req.branch && typeof p.url === 'string' && HTTPS_URL.test(p.url),
  );
  return typeof hit?.url === 'string' ? hit.url : null;
}
