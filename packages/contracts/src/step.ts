// Type gateway của `StepContext` (02 §4; Q2-F06-2, Owner chốt 2026-12-16): khai ở đây, `kernel` re-export, không khai lại.
// Phần lớn chỉ là type. Chi tiết chữ ký do feature chủ đổi bằng PR contracts riêng sau M0: F08 `CheckRunner`,
// F10 `GitGateway` / `WorkspaceHandle`, F09 `HumanGateway`, F14 `DecisionGateway` (decide.ts), F15 `MemoryGateway`
// (memory-pipeline.ts). `engine-host` nối bản rỗng ném `unsupported` cho tới khi feature chủ cài đặt.
import { z } from 'zod';
import { type AbortSignalLike, IdSchema } from './common.ts';
import type { DecisionGateway } from './decide.ts';
import type { MemoryGateway } from './memory-pipeline.ts';
import type { StepRunReason } from './session.ts';

// ───────────────────────── Finding (02 §3.7, §10.3) ─────────────────────────

export const FINDING_SEVERITIES = ['critical', 'major', 'minor', 'info'] as const;
export const FindingSeveritySchema = z.enum(FINDING_SEVERITIES);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;

/** Trạng thái vòng đời (02 §10.3); `merged_into` là trạng thái cuối, `dismissed` chỉ người mở lại được (`finding.reopen`, F09 R12). */
export const FINDING_STATES = ['open', 'reopened', 'marked_resolved', 'resolved', 'dismissed', 'merged_into'] as const;
export const FindingStateSchema = z.enum(FINDING_STATES);
export type FindingState = z.infer<typeof FindingStateSchema>;

/** `source_kind` của fingerprint (02 §10.3): `check:<tên>` | `review` | `policy`. */
export const FindingSourceSchema = z.union([z.enum(['review', 'policy']), z.templateLiteral(['check:', z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)])]);
export type FindingSource = z.infer<typeof FindingSourceSchema>;

/**
 * Một finding. Bước `check` / `review` / `policy` báo ra trong `StepResult.findings` (không có `state`; `id` = finding
 * đang mở mà bước báo lại, như `ref` của F07 R2, hoặc vắng = finding mới, kernel tính fingerprint). Trong
 * `StepContext.feedback`: finding đã lưu, có `id`, chỉ `open` / `reopened` (không bao giờ `dismissed`, INV-18).
 * `file`, `line` được `null` (ví dụ thiếu AC, F07 R2).
 */
export const FindingSchema = z.strictObject({
  id: IdSchema.optional(),
  file: z.string().min(1).max(1024).nullable(),
  line: z.number().int().positive().nullable(),
  severity: FindingSeveritySchema,
  message: z.string().min(1).max(4000),
  source: FindingSourceSchema,
  state: z.enum(['open', 'reopened']).optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

// ───────────────────────── Kết quả bước ─────────────────────────

/**
 * Kết quả `StepType.run` (02 §4). Bước fail luôn kèm `findings` (có thể rỗng); `message` là chi tiết cho người xem
 * (phần thêm của kernel, không phải event miền).
 *
 * `coveredSources`: nguồn finding mà lần chạy này đã chạy hết (02 §10.3 "chỉ xét khi bước chạy đủ phạm vi"). Có →
 * finding cũ của bước chỉ được đánh `resolved` khi nguồn của nó nằm trong danh sách; ví dụ bước `check` `[lint, test]`
 * dừng sớm vì `lint` fail (F08 R2) báo `['check:lint']` để finding `check:test` cũ giữ nguyên. Vắng = mọi nguồn của
 * bước đã chạy hết. Mảng rỗng = không nguồn nào (không đánh `resolved` finding nào). Bị bỏ qua khi bước bị huỷ hoặc
 * lỗi môi trường (`reason` thuộc nhóm chạy dở): khi đó không finding nào được đánh `resolved`.
 */
export type StepResult<O = unknown> =
  | { status: 'passed'; output: O; findings?: readonly Finding[]; coveredSources?: readonly FindingSource[] }
  | {
    status: 'failed';
    reason: StepRunReason;
    findings: readonly Finding[];
    coveredSources?: readonly FindingSource[];
    message?: string;
    output?: Partial<O>;
  }
  | { status: 'waiting'; waitFor: 'approval' | 'input' | 'children'; token: string };
export type StepWaiting = Extract<StepResult<never>, { status: 'waiting' }>;

// ───────────────────────── Gateway (feature chủ điền chi tiết) ─────────────────────────

/** Worktree của session (F10, T-10-08). */
export interface WorkspaceHandle {
  /** Thư mục worktree (tuyệt đối). */
  path: string;
  branch: string;
  /** File đổi so với commit base của session (đường dẫn tương đối, dấu `/`). */
  changedFiles(): Promise<readonly string[]>;
}

/** Chạy check của `.aidev/checks.yaml` (F08, T-08-05). `Req` / `Res` do T-08-01 chốt (`CheckRunRequest`, `CheckRunResult`). */
export interface CheckRunner<Req = unknown, Res = unknown> {
  run(req: Req, signal?: AbortSignalLike): Promise<Res>;
}

/**
 * Git của session (F10, T-10-09). `baseStatus` → `BaseStatus | null`, `pushAndPr` → `GitPrOutput` của contracts F10
 * (T-10-01); `checkedSha` của PR chỉ lấy từ bước `policy` passed ngay trước (INV-06, INV-08).
 */
export interface GitGateway<Base = unknown, Pr = unknown> {
  /** Commit kèm danh tính và trailer (`Aidev-Session`, `Aidev-Workflow`, `AI-Agent`); `sha: null` = không có gì để commit. */
  commit(message: string): Promise<{ sha: string | null }>;
  baseStatus(): Promise<Base | null>;
  pushAndPr(): Promise<Pr>;
}

/** Quyết định của người cho một approval (F09 plan §2). */
export type HumanOutcome =
  | { decision: 'approve' }
  | { decision: 'override'; reason: string }
  | { decision: 'request_changes'; comment: string }
  | { decision: 'reject'; comment: string }
  | { decision: 'submit'; values: Record<string, unknown> };

/** Duyệt / hỏi người (F09, T-09-02): treo bước (`waiting`, nhả slot — INV-05); chạy lại bước → đọc `outcome(token)`. */
export interface HumanGateway {
  requestApproval(req: { kind: string; title: string; payload: unknown; expiresInMs?: number; onChanges?: string }): StepWaiting;
  requestInput(req: { question: string; schema: unknown; kind?: 'input' | 'decision'; payload?: unknown }): StepWaiting;
  /** Quyết định đã ghi; `null` = chưa có. */
  outcome(token: string): HumanOutcome | null;
}

/** Nơi bước ghi tệp kết quả (log check, plan, diff…) dưới thư mục session; trả đường dẫn tuyệt đối. */
export interface ArtifactStore {
  write(name: string, data: string | Uint8Array): Promise<{ path: string }>;
}

/** Phần gateway của `StepContext` (02 §4). Kernel ghép với phần lõi (config, session, agents, signal…). */
export interface StepContextPorts {
  /** Finding `open` / `reopened` từ `on_fail.feedback: findings` (02 §3.7); không gồm `dismissed`. */
  feedback?: readonly Finding[];
  /** Nhận xét "Yêu cầu sửa" của approval khi chạy lại bước `on_changes` (02 §9, F09 AC-09-02). */
  humanFeedback?: { approvalId: string; comment: string };
  workspace?: WorkspaceHandle;
  /**
   * Bước `check` dùng dạng `CheckGateway` (`checks.ts`): `run` + `prepare?` đọc `checks.yaml` ở commit cấu hình; bước
   * `policy` dùng `CheckGateway.policy` (`PolicyPort`).
   */
  checks: CheckRunner;
  git: GitGateway;
  human: HumanGateway;
  decide: DecisionGateway;
  memory: MemoryGateway;
  artifacts: ArtifactStore;
}

/** Các gateway luôn có (engine-host nối theo từng step run). */
export type StepGateways = Pick<StepContextPorts, 'checks' | 'git' | 'human' | 'decide' | 'memory' | 'artifacts'>;
export const STEP_GATEWAY_KEYS = ['checks', 'git', 'human', 'decide', 'memory', 'artifacts'] as const satisfies readonly (keyof StepGateways)[];

/** Step run mà engine-host dựng gateway cho. */
export interface StepGatewayAt {
  sessionId: string;
  stepRunId: string;
  projectId: string | null;
}
