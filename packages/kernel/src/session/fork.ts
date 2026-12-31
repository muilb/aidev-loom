// `session.fork` (F10 R8, AC-10-08; 02 §2.4; T-10-12): session mới cùng hoặc khác workflow, `parent_id` = nguồn, base =
// `pushedSha` của bước `git.pr` passed gần nhất (đã PR), không thì commit cuối engine ghi nhận (`git.commit` passed gần
// nhất: `sha`, commit rỗng → `head_after`), chưa commit gì → base đã chốt của nguồn. Nguồn phải ở trạng thái cuối. Tạo
// qua `createSession` (cổng project + tiền kiểm workspace T-10-08 với base = commit nguồn, không fetch; commit cấu hình =
// commit nguồn, 02 §3.9), nên session mới đi qua scheduler như mọi session.
import {
  ApiFailure, CommitShaSchema, TERMINAL_STATES, apiError, type ApiParsedInput, type Db, type PrContinues, type SessionDetail, type WorkspacePin,
} from '@aidev/contracts';
import { readSnapshot } from '../runner/snapshot.ts';
import type { KernelServices } from '../services.ts';
import { createSession, type SessionFork } from './create.ts';
import { pinOf } from './pr-start.ts';
import { type Publish, type SessionRow, requireSessionRow } from './repo.ts';
import type { KernelRuntime } from './runtime.ts';

type ForkInput = ApiParsedInput<'session.fork'>;

interface RunRow {
  stepId: string;
  output: string | null;
  headAfter: string | null;
}

const sha = (v: unknown): string | null => (CommitShaSchema.safeParse(v).success ? (v as string) : null);
const field = (json: string | null, key: string): unknown => (json === null ? undefined : (JSON.parse(json) as Record<string, unknown>)[key]);

/** Commit fork của nguồn (F10 R8): `pushedSha` → commit cuối engine ghi nhận → base đã chốt. */
export function forkBase(db: Db, row: SessionRow, pinBaseSha: string): string {
  const steps = readSnapshot(db, row.snapshot).workflow.steps;
  const ids = (uses: string) => new Set(steps.filter((s) => s.uses === uses).map((s) => s.id));
  const prIds = ids('git.pr');
  const commitIds = ids('git.commit');
  const runs = db
    .prepare(`SELECT step_id AS stepId, output_json AS output, head_after AS headAfter FROM step_runs
              WHERE session_id = ? AND state = 'passed' ORDER BY id DESC`)
    .all<RunRow>(row.id);
  for (const r of runs) {
    const pushed = prIds.has(r.stepId) ? sha(field(r.output, 'pushedSha')) : null;
    if (pushed) return pushed;
  }
  for (const r of runs) {
    if (!commitIds.has(r.stepId)) continue;
    const last = sha(field(r.output, 'sha')) ?? sha(r.headAfter);
    if (last) return last;
  }
  return pinBaseSha;
}

/** Tách session để sửa theo góp ý PR (R8b, R14); chỉ gọi trong lõi, lệnh `session.fork` của màn hình không có các phần này. */
export interface ForkTarget extends Pick<SessionFork, 'onCreated'> {
  /** Commit để tách; `null` = như `session.fork` ({@link forkBase}). */
  sha: string | null;
  /**
   * Đẩy tiếp vào PR này; `sha` của nó phải là commit để tách. `null` = mở PR mới. Lõi không đọc được PR, nên nơi gọi (T-10-39) phải đã
   * kiểm `newPrReason === null`: không có commit lạ chạm `.aidev/`, danh sách file đổi đọc đủ, đã bỏ qua commit của base (R8b).
   */
  continues: PrContinues | null;
}

/** Session tách ra được không (F10 R8, R20): đã kết thúc, có worktree, không bắt đầu từ một PR. */
export function forkSource(src: SessionRow): WorkspacePin {
  if (!TERMINAL_STATES.includes(src.state)) {
    throw new ApiFailure(apiError('conflict', `session ${src.id} chưa kết thúc (đang ${src.state}), chưa fork được`, { reason: 'state' }));
  }
  const pin = pinOf(src);
  if (pin === null) throw new ApiFailure(apiError('validation_failed', 'Session nguồn không có worktree, không fork được', { reason: 'fork_needs_worktree' }));
  if (pin.fromPr) throw new ApiFailure(apiError('validation_failed', 'Session bắt đầu từ một PR không tách ra được', { reason: 'fork_from_pr' }));
  return pin;
}

export async function forkSession(services: KernelServices, rt: KernelRuntime, publish: Publish, input: ForkInput, target?: ForkTarget): Promise<SessionDetail> {
  const src = requireSessionRow(services.db, input.sessionId);
  const pin = forkSource(src);
  if (src.projectId === null) throw new Error(`kernel: session ${src.id} có worktree mà không có project`);
  const forkSha = target?.sha ?? forkBase(services.db, src, pin.baseSha);
  const srcWorkflow = readSnapshot(services.db, src.snapshot).workflow.id;
  const workflowId = input.workflowId ?? srcWorkflow;
  const same = workflowId === srcWorkflow;
  // Không đưa giá trị mới: cùng workflow giữ yêu cầu, tham số, tiêu đề; workflow khác giữ yêu cầu, tham số / tiêu đề theo mặc định của nó.
  const params = input.params ?? (same ? (JSON.parse(src.paramsJson) as Record<string, unknown>) : {});
  const request = input.request ?? src.request;
  const title = input.title ?? (same ? src.title : undefined);
  // Giữ nguyên yêu cầu thì đính kèm đi theo, chép riêng để dọn session nguồn không ảnh hưởng (F18 R20, R21).
  const attachments = input.request === undefined ? (rt.attachments?.copy(src.id) ?? []) : [];
  return createSession(
    services, rt, publish,
    {
      workflowId, projectId: src.projectId, params,
      ...(request !== null ? { request } : {}),
      ...(attachments.length ? { attachments } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(input.budget ? { budget: input.budget } : {}),
      ...(input.expectedWorkflow ? { expectedWorkflow: input.expectedWorkflow } : {}),
      // Branch base của nguồn: tên branch PR và bản nhóm (02 §3.9) theo đúng base của nguồn.
      base: { kind: pin.baseRef === pin.baseBranch ? 'local' : 'remote', branch: pin.baseBranch },
    } as ApiParsedInput<'session.create'>,
    { parentId: src.id, forkSha, ...(target?.continues ? { continues: target.continues } : {}), ...(target?.onCreated ? { onCreated: target.onCreated } : {}) },
  ).catch((err: unknown) => {
    // Không tạo được thì không ai biết mã của bản chép để bỏ ra.
    rt.attachments?.drop(attachments);
    throw err;
  });
}
