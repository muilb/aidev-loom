// Đưa commit đã kiểm tới PR (F10 R6, R8b): mở PR từ branch riêng của session, hoặc đẩy tiếp vào PR đang review khi session có
// `workspace_pin_json.continues`. Mọi điều kiện (INV-06, INV-08) đã kiểm ở `git-gateway.ts` trước khi vào đây.
import { PrCreatedPayloadSchema, PrUpdatedPayloadSchema, type BaseStatus, type GitPrOutput, type PrContinues, type WorkspaceInfo } from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import type { KernelServices } from '../services.ts';
import type { SessionRow } from '../session/repo.ts';
import type { PinnedWorktree, SessionGitPort } from './git-port.ts';
import { prBody, readProvenance } from './git-provenance.ts';
import type { Snapshot } from './snapshot.ts';

export interface PrDeliveryDeps {
  services: KernelServices;
  git: SessionGitPort;
  row: SessionRow;
  snap: Snapshot;
  ws: WorkspaceInfo;
  signal: AbortSignal;
}

interface Target { user: string; checkedSha: string; continues?: PrContinues | undefined; base: BaseStatus | null }
/** Kết quả đẩy: phần output riêng của từng cách, branch đã đẩy tới (`null` = không có remote), event của cách đó. */
interface Delivered {
  output: Omit<GitPrOutput, 'pushedSha' | 'baseStatus'>;
  pushedTo: string | null;
  announce(emit: Emit): void;
}

export function createPrDelivery(d: PrDeliveryDeps) {
  const { services, ws, row } = d;
  /** R8b: đẩy tiếp vào PR đang review, không tạo PR. */
  const pushInto = async (at: PinnedWorktree, continues: PrContinues, { user, checkedSha }: Target): Promise<Delivered> => {
    const { prUrl: url, branch } = continues;
    await d.git.pushContinued({ ...at, continues, user, checkedSha, lfs: ws.lfs, signal: d.signal });
    // Khối của app trong mô tả PR chưa được cập nhật (T-10-43).
    const bodyUpdated = false;
    return {
      output: { kind: 'pr', url, continued: true, bodyUpdated }, pushedTo: branch,
      announce: (emit) => emit({ type: 'pr_updated', actor: 'system', sessionId: row.id, payload: PrUpdatedPayloadSchema.parse({ url, branch, sha: checkedSha, bodyUpdated }) }),
    };
  };
  /** R5, R6: đẩy lên branch riêng của session rồi tạo PR; không có remote → `local`. */
  const openPr = async (at: PinnedWorktree, { user, checkedSha, base }: Target): Promise<Delivered> => {
    const { branch, baseBranch } = ws;
    const body = prBody(readProvenance(services.db, { sessionId: row.id, snap: d.snap, checkedSha, aidevVersion: d.git.appVersion }), base);
    const pushed = await d.git.push({ ...at, branch, user, checkedSha, lfs: ws.lfs, signal: d.signal });
    const { kind, url } = pushed ? await d.git.createPr({ ...at, branch, user, baseBranch, title: row.title, body, signal: d.signal }) : { kind: 'local' as const, url: undefined };
    const output = { kind, ...(url ? { url } : {}) };
    return {
      output, pushedTo: pushed ? branch : null,
      announce: (emit) => emit({ type: 'pr_created', actor: 'system', sessionId: row.id, payload: PrCreatedPayloadSchema.parse({ ...output, branch, baseBranch }) }),
    };
  };

  return (at: PinnedWorktree, target: Target): Promise<Delivered> => (target.continues ? pushInto(at, target.continues, target) : openPr(at, target));
}
