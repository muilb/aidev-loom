// Nối `service-pr-review` (F10 R17–R20; ADR-036; T-10-58): file chữ của PR đi theo đường đính kèm (F18), nên qua đúng bộ kiểm và che khoá
// của bản nháp, và được dọn như mọi đính kèm khác. Bộ đọc GitHub và phần thẻ do bên gọi đưa vào.
import { type GhClient, type GitClient, readOpenPrs, readPrSource } from '@aidev/adapter-git';
import { ATTACHMENT_FROM_PR, type Db } from '@aidev/contracts';
import { type HandlerRegistrar, runtimeOf } from '@aidev/kernel';
import type { Drafts } from '@aidev/service-attachments';
import { type PrFilePort, type PrReadPort, type PrReviewDeps, registerPrReviewHandlers } from '@aidev/service-pr-review';
import { createProjectStore } from '@aidev/service-project';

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

export interface PrReviewWiring extends Omit<PrReviewDeps, 'file'> {
  drafts: Pick<Drafts, 'add' | 'read' | 'remove'>;
}

/** Đăng ký `pr.open`, `pr.source` và nối cổng `prSource` của lõi: từ đây `session.create` nhận `fromPr`. */
export function prReviewRegistrar({ drafts, ...deps }: PrReviewWiring): HandlerRegistrar {
  return (r) => {
    const port = registerPrReviewHandlers(r, { ...deps, file: prFilePort(drafts) });
    const rt = runtimeOf(r.services);
    if (rt) rt.prSource = port;
  };
}
