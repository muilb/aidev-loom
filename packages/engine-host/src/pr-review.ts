// Nối `service-pr-review` (F10 R17–R23; ADR-036; T-10-58, T-10-64): file chữ của PR đi theo đường đính kèm (F18), nên qua đúng bộ kiểm và che khoá
// của bản nháp, và được dọn như mọi đính kèm khác. Mọi lần gọi GitHub dùng `gh` của người dùng.
import { type GhClient, type GitClient, findPrReview, prDiffLines, readOpenPrs, readPrReviewState, readPrSource, sendPrReview } from '@aidev/adapter-git';
import { ATTACHMENT_FROM_PR, type Db } from '@aidev/contracts';
import { type HandlerRegistrar, runtimeOf } from '@aidev/kernel';
import type { Drafts } from '@aidev/service-attachments';
import { type PrCardPort, type PrFilePort, type PrPostPort, type PrReadPort, registerPrReviewHandlers } from '@aidev/service-pr-review';
import { createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';

/**
 * Đọc PR của repo `origin` bằng `gh` của người dùng (R17). URL lấy đúng như ghi trong cấu hình của repo, là nơi người dùng nói repo của họ
 * ở đâu; không có project hay không có `origin` thì coi như không đọc được.
 */
export function prReader({ git, gh, db }: { git: Pick<GitClient, 'out'>; gh: GhClient | undefined; db: Db }): PrReadPort {
  const projects = createProjectStore(db);
  const at = async (projectId: string): Promise<{ repo: string; remoteUrl: string } | null> => {
    const repo = projects.getActive(projectId)?.path;
    if (repo === undefined) return null;
    try {
      return { repo, remoteUrl: (await git.out(repo, ['config', '--get', 'remote.origin.url'])).trim() };
    } catch {
      return null;
    }
  };
  return {
    async open(projectId) {
      const repo = await at(projectId);
      return repo ? readOpenPrs(gh, repo) : { ok: false, error: 'failed' };
    },
    async read({ projectId, prUrl }) {
      const repo = await at(projectId);
      return repo ? readPrSource(gh, { ...repo, prUrl }) : { ok: false, error: 'failed' };
    },
  };
}

/** Đăng nhận xét lên PR (R21–R23) bằng `gh` của người dùng, từ repo của project: worktree của session có thể đã dọn. */
export function prPoster({ git, gh, db }: { git: GitClient; gh: GhClient | undefined; db: Db }): PrPostPort {
  const projects = createProjectStore(db);
  const run = async <A extends { projectId: string }, R, N>({ projectId, ...at }: A, none: N, fn: (at: Omit<A, 'projectId'> & { repo: string }) => Promise<R>): Promise<R | N> => {
    const repo = projects.getActive(projectId)?.path;
    return repo === undefined ? none : fn({ ...at, repo });
  };
  return {
    state: (at) => run(at, { ok: false }, (r) => readPrReviewState(gh, r)),
    find: (at) => run(at, { ok: false }, (r) => findPrReview(gh, r)),
    send: (at) => run(at, { result: 'refused', message: 'project_not_found' }, (r) => (gh ? sendPrReview(gh, r) : Promise.resolve({ result: 'refused', message: 'gh_missing' }))),
    diff: (at) => run(at, null, (r) => prDiffLines(git, r)),
  };
}

/** Giữ file chữ của PR như một bản nháp có dấu `origin: 'pr'` (không tính vào 5 file của người dùng, R19); trả lại đúng chữ bản nháp đang giữ để so với bản đã xem. */
export const prFilePort = (drafts: Pick<Drafts, 'add' | 'read' | 'remove'>): PrFilePort => ({
  keep(name, text) {
    const { id } = drafts.add({ name, data: new TextEncoder().encode(text), encoding: 'utf-8' }, ATTACHMENT_FROM_PR);
    try {
      return { id, kept: new TextDecoder().decode(drafts.read(id) ?? new Uint8Array()) };
    } catch (err) {
      drafts.remove(id); // đọc lại hỏng thì không để sót bản nháp
      throw err;
    }
  },
  drop: (id) => drafts.remove(id),
});

export interface PrReviewWiring {
  git: GitClient;
  gh: GhClient | undefined;
  drafts: Pick<Drafts, 'add' | 'read' | 'remove'>;
  card: PrCardPort;
}

/** Đăng ký `pr.open`, `pr.source`, `pr.review.*` và nối cổng `prSource` của lõi: từ đây `session.create` nhận `fromPr`. */
export function prReviewRegistrar({ git, gh, drafts, card }: PrReviewWiring): HandlerRegistrar {
  return (r) => {
    const at = { git, gh, db: r.services.db };
    const port = registerPrReviewHandlers(r, { pr: prReader(at), card, post: prPoster(at), file: prFilePort(drafts), baseBranch: (id) => createProjectStore(at.db).getActive(id)?.meta.baseBranch ?? null, locale: () => createSettingsStore(r.services).get().general.language });
    const rt = runtimeOf(r.services);
    if (rt) rt.prSource = port;
  };
}
