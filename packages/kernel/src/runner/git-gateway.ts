// `ctx.git` của session có worktree (F10 R4–R6, T-10-09; 02 §4): commit có danh tính dev + trailer, kiểm base đã đổi,
// push đúng `checkedSha` + PR kèm mục nguồn gốc. Lệnh git ở `adapters/git` qua `SessionGitPort` (engine-host nối), luôn
// chạy với `gitDir` đã ghim trong `workspace_json`. Event `pushed`, `pr_created`, `base_conflict` ghi ở đây (F13 R1).
import {
  BaseConflictPayloadSchema, GitPrOutputSchema, PrCreatedPayloadSchema, PushedPayloadSchema, WorkspacePinSchema,
  type BaseStatus, type GitGateway, type GitPrOutput, type GitTrailer, type WorkspaceInfo,
} from '@aidev/contracts';
import { eventList } from '../events/fit.ts';
import type { KernelServices } from '../services.ts';
import type { SessionRow } from '../session/repo.ts';
import type { SessionWorktreePort } from '../session/runtime.ts';
import type { PinnedWorktree, SessionGitPort } from './git-port.ts';
import { agentTrailers, prBody, readProvenance } from './git-provenance.ts';
import { policyCheckedSha } from './policy-gate.ts';
import type { Snapshot } from './snapshot.ts';

/** Lỗi của gateway trước khi gọi adapter; `code` theo nhóm lý do của bước (`config_error` / `workspace_error`). */
export class GitGatewayError extends Error {
  readonly code: 'config_error' | 'workspace_error';
  readonly reason: 'identity_missing' | 'checked_sha_missing' | 'head_mismatch' | 'pin_missing';
  constructor(code: GitGatewayError['code'], reason: GitGatewayError['reason'], message: string) {
    super(message);
    this.name = 'GitGatewayError';
    this.code = code;
    this.reason = reason;
  }
}

export interface GitGatewayDeps {
  services: KernelServices;
  worktrees: SessionWorktreePort;
  git: SessionGitPort;
  row: SessionRow;
  stepRunId: string;
  snap: Snapshot;
  ws: WorkspaceInfo;
  signal: AbortSignal;
  onError?: ((err: unknown) => void) | undefined;
}

export function createGitGateway(d: GitGatewayDeps): GitGateway<BaseStatus, GitPrOutput> {
  const { services, ws, row } = d;
  const pinned = (): PinnedWorktree => {
    if (ws.gitDir === undefined) throw new GitGatewayError('workspace_error', 'pin_missing', 'workspace_json thiếu gitDir');
    return { path: ws.path, gitDir: ws.gitDir };
  };
  const head = () => d.worktrees.readHead(pinned());
  const baseStatusAt = (sha: string) => d.git.baseStatus({ ...pinned(), baseRef: ws.baseRef, baseSha: ws.baseSha, sha, signal: d.signal });

  return {
    async commit(message) {
      const at = pinned();
      const identity = await d.git.identity(at);
      if (!identity) throw new GitGatewayError('config_error', 'identity_missing', 'Thiếu danh tính git (user.name / user.email) của dev (F10 R4)');
      const trailers: GitTrailer[] = [
        { key: 'Aidev-Session', value: row.id },
        { key: 'Aidev-Workflow', value: `${d.snap.workflow.id}@${d.snap.hash.slice(0, 8)}` },
        ...agentTrailers(services.db, row.id, d.stepRunId),
      ];
      return d.git.commit({ ...at, message, identity, trailers, baseSha: ws.baseSha, signal: d.signal });
    },

    async baseStatus() {
      return baseStatusAt(await head());
    },

    async pushAndPr() {
      const at = pinned();
      // INV-08: chỉ nhận `checkedSha` từ bước `policy` passed / override đứng ngay trước (T-08-08).
      const checkedSha = policyCheckedSha(services.db, d.snap.workflow.steps, row.id, d.stepRunId);
      if (checkedSha === null) throw new GitGatewayError('workspace_error', 'checked_sha_missing', 'Bước policy ngay trước PR chưa pass / chưa được override (INV-08)');
      // INV-06: chỉ push đúng commit đã kiểm; HEAD đổi sau bước kiểm → không push (adapter kiểm lại lúc push).
      const now = await head();
      if (now !== checkedSha) throw new GitGatewayError('workspace_error', 'head_mismatch', `HEAD ${now} khác checkedSha ${checkedSha} (INV-06), không push`);
      if (row.workspacePinJson === null) throw new GitGatewayError('workspace_error', 'pin_missing', 'Session thiếu workspace_pin_json');
      const { user } = WorkspacePinSchema.parse(JSON.parse(row.workspacePinJson));
      // R5b: chỉ cảnh báo, không chặn; đọc lỗi → bỏ qua phần base.
      let base: BaseStatus | null = null;
      try {
        base = await baseStatusAt(checkedSha);
      } catch (err) {
        if (d.signal.aborted) throw err;
        d.onError?.(err);
      }
      const body = prBody(readProvenance(services.db, { sessionId: row.id, snap: d.snap, checkedSha, aidevVersion: d.git.appVersion }), base);
      const pushed = await d.git.push({ ...at, branch: ws.branch, user, checkedSha, lfs: ws.lfs, signal: d.signal });
      const pr = pushed
        ? await d.git.createPr({ ...at, branch: ws.branch, user, baseBranch: ws.baseBranch, title: row.title, body, signal: d.signal })
        : { kind: 'local' as const };
      const output = GitPrOutputSchema.parse({ kind: pr.kind, ...(pr.url ? { url: pr.url } : {}), pushedSha: checkedSha, ...(base ? { baseStatus: base } : {}) });
      services.events.transact((emit) => {
        const sessionId = row.id;
        if (base && base.conflicts.length > 0) {
          // PR đã tạo ở trên: danh sách dài không được làm hỏng bước. Danh sách đủ nằm ở output của bước (`baseStatus`).
          emit({ type: 'base_conflict', actor: 'system', sessionId, payload: BaseConflictPayloadSchema.parse({ aheadBy: base.aheadBy, files: eventList(base.conflicts) }) });
        }
        if (pushed) emit({ type: 'pushed', actor: 'system', sessionId, payload: PushedPayloadSchema.parse({ branch: ws.branch, sha: checkedSha, lfs: ws.lfs }) });
        const prPayload = { kind: output.kind, ...(output.url ? { url: output.url } : {}), branch: ws.branch, baseBranch: ws.baseBranch };
        emit({ type: 'pr_created', actor: 'system', sessionId, payload: PrCreatedPayloadSchema.parse(prPayload) });
      });
      return output;
    },
  };
}
