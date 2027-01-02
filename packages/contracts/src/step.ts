// Type gateway của `StepContext` (02 §4; Q2-F06-2, Owner chốt 2026-12-16): khai ở đây, `kernel` re-export, không khai lại.
// Phần lớn chỉ là type. Chi tiết chữ ký do feature chủ đổi bằng PR contracts riêng sau M0: F08 `CheckRunner`,
// F10 `GitGateway` / `WorkspaceHandle`, F09 `HumanGateway`, F14 `DecisionGateway` (decide.ts), F15 `MemoryGateway`
// (memory-pipeline.ts). `engine-host` nối bản rỗng ném `unsupported` cho tới khi feature chủ cài đặt.
import type { AbortSignalLike } from './common.ts';
import type { DecisionGateway } from './decide.ts';
import type { Finding, FindingSource } from './finding.ts';
import type { MemoryGateway } from './memory-pipeline.ts';
import type { ReviewGateway } from './review.ts';
import type { CutOff, StepRunReason } from './session.ts';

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
 *
 * `unseenFindings`: id các finding đang mở mà bước chưa được xem vì danh sách trong prompt bị cắt (F06 R20): không báo lại thì vẫn mở.
 */
export type StepResult<O = unknown> =
  | { status: 'passed'; output: O; findings?: readonly Finding[]; coveredSources?: readonly FindingSource[]; unseenFindings?: readonly string[] }
  | {
    status: 'failed';
    reason: StepRunReason;
    findings: readonly Finding[];
    coveredSources?: readonly FindingSource[];
    unseenFindings?: readonly string[];
    message?: string;
    output?: Partial<O>;
    /** Bước không có kết quả vì lý do bên ngoài (hết giờ, mất mạng, tiến trình AI chết): `on_fail.goto` chạy lại chính bước này (F07 R3b).
     * Bước `review` và bước `agent` có `fail_when` báo. */
    cutOff?: CutOff;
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

/** Dữ liệu có sẵn của session cho `summary: session` (F06 R21). Chữ thô: bước `agent` che khoá và cắt trước khi đưa vào prompt. */
export interface SessionSummary {
  /** Mỗi bước một dòng theo thứ tự chạy lần đầu, kết quả của lần chạy mới nhất; không gồm lần chạy đang hỏi. */
  steps: readonly { id: string; uses: string; runs: number; state: string; reason: string | null }[];
  checks: readonly { name: string; status: string }[];
  /** Lý do của mỗi lần "Yêu cầu sửa", cũ trước. */
  changeRequests: readonly string[];
  /** Nặng trước; không gồm finding đã gộp vào finding khác. */
  findings: readonly { severity: string; file: string | null; line: number | null; message: string; state: string; note: string | null }[];
  /** Đã commit trong session; `added` / `deleted` null = nhị phân. null = không đọc được git. */
  files: readonly { status: string; path: string; added: number | null; deleted: number | null }[] | null;
  /** Tiêu đề bài học đã có trong kho về phần đang sửa (F15 R16), để bước ghi nhớ không ghi lại điều đã có. */
  lessons: readonly string[];
  /** Session đang hoặc đã làm một thẻ trên trạm: ghi nhớ của nó có thể rời máy (F15 R37). */
  onCard: boolean;
}
export interface SummaryGateway {
  session(): Promise<SessionSummary>;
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
  /** Bước `review` (F07); bước `agent` có `changes` chỉ dùng `target`, `seen`, `diff` (F06 R19). */
  review: ReviewGateway;
  artifacts: ArtifactStore;
  /** Bước `agent` có `summary: session` (F06 R21). */
  summary: SummaryGateway;
}

/** Các gateway luôn có (engine-host nối theo từng step run). */
export type StepGateways = Pick<StepContextPorts, 'checks' | 'git' | 'human' | 'decide' | 'memory' | 'review' | 'artifacts' | 'summary'>;
export const STEP_GATEWAY_KEYS = ['checks', 'git', 'human', 'decide', 'memory', 'review', 'artifacts', 'summary'] as const satisfies readonly (keyof StepGateways)[];

/** Step run mà engine-host dựng gateway cho. */
export interface StepGatewayAt {
  sessionId: string;
  stepRunId: string;
  projectId: string | null;
}
