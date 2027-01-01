// Phụ thuộc của luồng phiên + chat mà `KernelServices` (db, events, bus, now) chưa có: workflow built-in, project,
// resolve agent (luồng B, F12 T-12-05), … Engine-host gắn một lần lúc khởi động bằng `attachRuntime(services, rt)`;
// chưa gắn → module không đăng ký handler (engine chỉ có `ping`). Kernel chỉ biết interface (01 §3.1).
import type {
  AgentRef, AgentRole, AgentStep, ApiFailure, DecisionGateway, GitConfigEnforceResult, GitConfigSnapshot, FromPrInput, GuardDef, Id, Locale, MemoryUsageTotals, PrStart, RoleAssignment, RoleDefinition, ResolveSkipReason, SessionBase,
  StepGatewayAt, StepGateways, TeamConstraints,
  BudgetSettings, QueueReason, TrustCommand, Workflow, WorkflowSource, WorkspacePin,
} from '@aidev/contracts';
import type { GuardHost, GuardScriptHost, GuardTrust, ShellInspector, SnapshotGuard } from '@aidev/guard';
import type { ProviderRegistry } from '../provider-registry.ts';
import type { AttachmentPort } from '../runner/attachment-port.ts';
import type { FindingsPort } from '../runner/findings.ts';
import type { NotesPort } from '../runner/notes.ts';
import type { ReviewPort } from '../human/port.ts';
import type { SessionGitPort } from '../runner/git-port.ts';
import type { SessionPlugin, StepRegistry } from '../runner/step-type.ts';
import type { KernelServices } from '../services.ts';

export interface WorkflowEntry {
  workflow: Workflow;
  source: WorkflowSource;
  /** Mã nội dung (`expectedWorkflow.hash`): SHA-256 của workflow đã parse. */
  hash: string;
  /** Commit đã đọc nguồn project để chọn bản này, kể cả khi ra built-in; vắng = không đọc nguồn project. */
  configAt?: string;
}

/** Nguồn workflow theo thứ tự ưu tiên 02 §3.9 (built-in < user < project). */
export interface WorkflowLookup {
  /**
   * `sha` vắng = commit cấu hình mặc định, không fetch. Không có → undefined; lỗi đọc git thì ném, không trả bản của nguồn khác.
   * Mỗi lần gọi trả một object mới: bên cài nhận ra đúng bản cổng đã kiểm theo object này.
   */
  get(id: string, at: { projectId: string | null; sha?: string }): Promise<WorkflowEntry | undefined>;
  /** Bản của `id` có thể khác nhau theo commit của project không; false (vd. chat, chỉ chạy built-in) → `get` không đọc project. */
  byCommit(id: string): boolean;
}

export interface ProjectInfo {
  id: string;
  name: string;
  /** Thư mục project (đã chuẩn hoá). Chat đọc working tree hiện tại (F04 R1). */
  path: string;
}

/** Phạm vi đọc (02 §7.3): `readAllow` = đường dẫn được đọc thêm (chỉ đọc) khi `worktree`. */
export interface ReadScopeInfo {
  readScope: 'worktree' | 'unrestricted';
  readAllow: readonly string[];
  /** `allowUnscopedProviders` của project sau ràng buộc nhóm (02 §7.3, F12 R16; T-06-32). Chỉ `true` mới cho; vắng = không. */
  allowUnscoped?: boolean;
}

export interface ProjectLookup {
  get(id: string): ProjectInfo | undefined;
}

export interface ResolveSkip {
  ref: { provider: string; model: string };
  reason: ResolveSkipReason;
}

/**
 * Kết quả `resolveAgent(role, ctx)` (02 §7.2): mục chọn + lý do bỏ qua các mục trước + phần còn lại của chuỗi. `unscoped`: chạy
 * ở `worktree` mà không ép được phạm vi đọc (nhờ `allowUnscoped`); vào snapshot để UI hiện nhãn cảnh báo (AC-06-18).
 * `onUnavailable`, `diversity` vào snapshot cho dự phòng lúc chạy (F06 R5b): vắng = `fail`, `model`.
 */
export type AgentResolution =
  | { ok: true; ref: AgentRef; skipped: ResolveSkip[]; rest: AgentRef[]; unscoped?: true; onUnavailable?: 'next'; diversity?: RoleAssignment['diversity'] }
  | { ok: false; skipped: ResolveSkip[] };

export interface AgentResolver {
  /**
   * `configAt`: đọc vai trò và `restrict` của project ở commit này; vắng = commit cấu hình mặc định. `implementers`: agent đã chọn
   * của các vai trò base `implementer` trong cùng session, để so `diversity`. Riêng reviewer của bước `review` (T-07-05): `peers` = agent
   * của các reviewer đứng trước trong bước, luôn phải khác model; `diversity` = mức ghi trong bước, thay mức của vai trò.
   */
  resolve(role: string, ctx: {
    projectId: string | null; configAt?: string; spec?: AgentStep['with']['agent']; implementers?: readonly AgentRef[];
    peers?: readonly AgentRef[]; diversity?: RoleAssignment['diversity'];
    /** Session bắt đầu từ một PR: chỉ provider khai `capabilities.prSource` (F10 R20). */
    fromPr?: boolean;
  }): Promise<AgentResolution>;
  /** Vai trò gốc của `role` (cùng nguồn với `resolve`); null = chưa khai báo. */
  baseOf(role: string, ctx: { projectId: string | null; configAt?: string }): Promise<AgentRole | null>;
}

/** Cài đặt app mà luồng phiên đọc (F12; Phase 1 do luồng B giữ). Đọc mỗi lần dùng để đổi có hiệu lực ngay. */
export interface RuntimeSettings {
  maxParallel(): number;
  /** `providers.<id>.maxConcurrent` (02 §5, F12 R8); vắng = mặc định 2. */
  maxConcurrent?(provider: string): number;
  /** `limits.maxPerProject` (02 §14.1); vắng = mặc định 2. */
  maxPerProject?(): number;
  /** Mặc định chat + trần session (F12 R9, 02 §14.2); vắng = `DEFAULT_CHAT_BUDGET` / `APP_BUDGET_CAP`. */
  budget?(): Pick<BudgetSettings, 'chat' | 'session'>;
  /** `decisions.callsPerSession` (F12 R18), đọc một lần lúc tạo session; vắng = `DEFAULT_DECISION_BUDGET.calls`. */
  decisionCalls?(): number;
  locale(): Locale;
  /** Guard cấp app đang bật (F12 R17): chỉ dùng khi snapshot không ghi guard (`Snapshot.guards` null); vắng → chặn mọi tool. */
  guards?(): readonly GuardDef[];
}

/** Khe snapshot (02 §3.10, `runner/snapshot.ts`): `plugin` / `decisions` / `pr` / `policy` → khoá trong JSON cột workflow / policy; `memory*` → cột riêng. */
export type SnapshotSlotKey = 'plugin' | 'decisions' | 'pr' | 'policy' | 'memoryVersions' | 'memoryConfig';

export interface SnapshotScope {
  projectId: string | null;
  entry: WorkflowEntry;
  /**
   * Commit cấu hình đã chốt của session (02 §3.9; T-10-08, T-05-12): nguồn đọc `.aidev/` ở đúng commit này, cùng commit mà cổng
   * tạo session đã kiểm. Vắng → bên cài đọc commit cấu hình như ngoài session.
   */
  configAt?: string;
}

/**
 * Khe do task khác cài (engine-host nối): `build` chạy lúc tạo session, trước transaction. Trả `null` = khe trống. Lỗi
 * `ApiFailure` (vd. chưa tin cậy) đi thẳng ra `session.create`. Giá trị phải là JSON.
 */
export interface SnapshotSlot {
  key: SnapshotSlotKey;
  build(scope: SnapshotScope): Promise<unknown>;
}

/** Nguồn phần lõi của snapshot (engine-host nối; bỏ trống = không có nguồn). */
export interface SnapshotSources {
  /**
   * Nội dung `prompt_file` (F05 R6: tương đối với thư mục workflow, ở nguồn của workflow); không có → `null`.
   * Kernel đã chặn đường dẫn tuyệt đối / `..` / `~` và trần kích thước (sau khi đọc). Bên cài (engine-host) PHẢI thêm:
   * - đọc từ bản cấu hình đã tin cậy của `.aidev` (F12: bản copy đã duyệt, không phải worktree agent có thể sửa);
   * - `realpath` của file phải nằm trong thư mục workflow (chặn symlink / junction trỏ ra ngoài);
   * - từ chối tên thiết bị Windows ở mọi đoạn (`con`, `nul`, `prn`, `aux`, `com1`–`com9`, `lpt1`–`lpt9`, kể cả có đuôi
   *   như `nul.md`), đường dẫn `\\?\` / `\\.\`, và file không phải file thường;
   * - đọc tối đa `PROMPT_FILE_MAX_BYTES` + 1 byte (không nạp cả file lớn vào bộ nhớ); kernel thấy vượt trần → `too_large`.
   */
  promptFile?(scope: SnapshotScope, path: string): Promise<string | null>;
  /**
   * Guard áp cho session: cấp app đang bật + `.aidev/guards.yaml` đã hợp bản nhóm (02 §7.3; T-12-17), đúng thứ tự chạy.
   * Guard cấp app phải mang `source: 'app'`; vắng = guard `.aidev/`, chỉ chạy khi lệnh đã tin cậy (INV-21, T-06-23).
   * Đã nối thì mảng trả về (kể cả rỗng = không có guard) được ghi vào snapshot; tối đa `SNAPSHOT_GUARDS_MAX`, vượt → lỗi.
   * Chưa nối (Phase 1 / trước T-12-17) → `Snapshot.guards` là `null` = "chưa biết", không phải "không có guard".
   */
  guards?(scope: SnapshotScope): Promise<readonly SnapshotGuard[]>;
  /** Định nghĩa vai trò tuỳ chỉnh (01 §3.3) trong số `roleIds` mà workflow dùng; vai trò base không trả. */
  customRoles?(scope: SnapshotScope, roleIds: readonly string[]): Promise<readonly RoleDefinition[]>;
  /**
   * Nội dung file hướng dẫn của vai trò (F12 R6d), chỉ gọi cho vai trò có khai. Bên cài PHẢI trả đúng chữ mà cổng tin cậy vừa kiểm cho
   * `scope.entry` (INV-21), không đọc lại; chưa kiểm hay không đọc được → `null`, session không được tạo.
   */
  roleInstructions?(scope: SnapshotScope, roleId: string): Promise<string | null>;
  /**
   * Ràng buộc nhóm đã áp + `teamConfigSha` của project (02 §3.9, §3.10; F12 R2c; T-08-12). Chỉ gọi khi session có project;
   * chưa nối → `Snapshot.team` null. Không đọc được ràng buộc → bên cài ném `ApiFailure` (không tạo session, 02 §3.9b).
   */
  team?: TeamConstraintsPort;
  /**
   * Tập lệnh dev đã tin cậy của project lúc tạo session (INV-21; T-08-12): lúc chạy, lệnh `.aidev/` chỉ chạy khi có trong
   * tập này đúng nội dung. Chưa nối / session không project → `Snapshot.trustedCommands` null = không lệnh nào chạy được.
   */
  trustedCommands?(projectId: string): Promise<readonly TrustCommand[]>;
}

/** Port lõi (T-08-12): `engine-host` nối tới `teamConstraints(projectId)` của `service-config` (T-12-16). */
export interface TeamConstraintsPort {
  /** `configAt`: commit cấu hình đã chốt của session (`SnapshotScope.configAt`); vắng → commit cấu hình hiện tại. */
  constraints(projectId: string, configAt?: string): Promise<TeamConstraints>;
}

/** `cwd` = thư mục agent chạy; `summary` = phần đầu kết quả tool, đã che secret (`tool_result.summary`, 02 §5). */
export interface ExecutedToolCall {
  tool: string;
  input: unknown;
  cwd: string;
  summary: string;
}

/** Lý do chờ của bước đang chạy mà lõi không tự biết (khoá `exclusive` của check, F08 R2b; T-08-17). */
export interface StepWaits {
  /** Lý do chờ hiện tại của session; null = không chờ. */
  reason(sessionId: string): QueueReason | null;
  /** Gọi `fn` mỗi lần lý do của một session đổi; trả hàm bỏ nghe. */
  watch(fn: (sessionId: string) => void): () => void;
}

export interface KernelRuntime {
  /** `<AIDEV_HOME>` (01 §5.1): transcript ở `sessions/<id>/transcript/`. */
  home: string;
  /** Id executor của engine này (lease, 02 §14.1). */
  executorId: string;
  workflows: WorkflowLookup;
  projects: ProjectLookup;
  /**
   * Phạm vi đọc hiệu lực lúc gọi: project ghi đè, không thì theo app, rồi siết theo ràng buộc nhóm (02 §7.3, §12.1; T-06-49).
   * `null` = không project. Bất đồng bộ vì đọc git, nên không nằm trong `ProjectInfo`. Dùng qua `currentReadScope` /
   * `sessionReadScope` (bỏ trống hoặc ném lỗi → phía chặt).
   */
  readScope?(projectId: string | null): Promise<ReadScopeInfo>;
  agents: AgentResolver;
  providers: ProviderRegistry;
  steps: StepRegistry;
  /**
   * Gateway của `StepContext` cho một step run (02 §4: checks, git, human, decide, memory, artifacts). Engine-host nối;
   * gateway chưa có feature chủ cài đặt ném `unsupported`.
   */
  stepGateways(at: StepGatewayAt): StepGateways;
  settings: RuntimeSettings;
  /** Nguồn phần lõi của snapshot (prompt_file, guard, vai trò tuỳ chỉnh — 02 §3.10); bỏ trống = không có nguồn. */
  snapshotSources?: SnapshotSources;
  /** Khe snapshot do task khác cài (plugin, policy nhóm, memory); chạy theo thứ tự lúc tạo session. */
  snapshotSlots?: readonly SnapshotSlot[];
  /**
   * Mở plugin snapshot theo khe `plugin` của session cho lượt gọi `command` (T-06-27): băm lại nội dung trước khi trả. Không mở được / sai nội dung →
   * null; bỏ trống → bước cần slash command, skill hay CLAUDE.md của snapshot không chạy.
   */
  openPlugin?(slot: unknown, command?: string): Promise<SessionPlugin | null>;
  /** Vòng đời finding (02 §10.3, `service-review` cài — T-06-12); bỏ trống → `StepResult.findings` không ghi. */
  findings?: FindingsPort;
  /** Ghi nhớ tạm của session (F15 R34–R36, `service-memory-notes` cài); bỏ trống → không lưu ghi nhớ. */
  notes?: NotesPort;
  /**
   * Port người tham gia (F09, `service-review` cài — T-09-03): có → `ctx.human` của lõi (`kernel/human`), topic `approvals`.
   * Bỏ trống → `ctx.human` lấy từ `stepGateways`.
   */
  review?: ReviewPort;
  /**
   * Cổng quyết định của step run (`ctx.decide`, F14; `service-decisions` cài — T-14-05, engine-host nối ở T-14-11). Bỏ trống
   * → `disabledDecisionGateway` (`decide` của `stepGateways` không dùng).
   */
  decide?(at: StepGatewayAt): DecisionGateway;
  /**
   * Báo từng tool call agent đã chạy xong, không lỗi (F15 R31, T-15-12). Chỉ để đo: cổng ném lỗi → ghi log, lượt chạy tiếp.
   * Bỏ trống, hoặc session không project → không báo.
   */
  onToolDone?(at: StepGatewayAt, call: ExecutedToolCall): void;
  /** Lý do chờ của session `running` ngoài lượt agent (02 §6.1, T-08-17); bỏ trống → chỉ có lý do chờ lượt agent. */
  stepWaits?: StepWaits;
  /** `usage.memory` của session (F15 R47), đọc từ DB mỗi lần dựng `SessionDetail`; bỏ trống → `usage` không có `memory`. */
  memoryUsage?(sessionId: string): MemoryUsageTotals;
  /** Đính kèm của người dùng (F18, `service-attachments`); bỏ trống → tạo session kèm đính kèm bị từ chối. */
  attachments?: AttachmentPort;
  /** Bỏ trống → tạo session từ PR bị từ chối. */
  prSource?: PrSourcePort;
  /** Đăng ký việc dọn khi engine đóng (dừng lượt đang chạy). */
  onClose(fn: () => void): void;
  onError?(err: unknown): void;
  /** Môi trường máy cho `toolGuard` (home, %APPDATA%, realpath); bỏ trống = máy thật. Test tiêm bản giả. */
  guardHost?: GuardHost;
  /** Bộ kiểm lệnh shell cho bước shell của guard (T-06-25, `adapters/isolation`); bỏ trống → Bash / PowerShell bị chặn. */
  shellInspector?: ShellInspector;
  /** Chạy guard script (02 §7.3 bước 4, `adapters/process`); bỏ trống mà session có guard → mọi tool bị chặn. */
  guardScripts?: GuardScriptHost;
  /** So guard `.aidev/` với tập lệnh đã tin cậy (INV-21, `service-config`); bỏ trống mà có guard `.aidev/` → mọi tool bị chặn. */
  guardTrust?: GuardTrust;
  /**
   * Lọc đường dẫn bị `.gitignore` (tương đối, dấu `/`) cho `project.files` — engine-host gắn bằng adapter git
   * (`git check-ignore`). Bỏ trống → không lọc (chỉ bỏ `.git`).
   */
  gitIgnored?(root: string, paths: readonly string[]): Promise<ReadonlySet<string>>;
  /**
   * Chạy phần đọc của một lần tạo session trong một phạm vi mà mỗi ref git chỉ đọc một lần (T-10-19, `adapters/git`
   * `withRefView`). Phạm vi đóng trước khi ghi session. Bỏ trống → chạy thẳng, mỗi bước tự đọc.
   */
  refView?<T>(read: () => Promise<T>): Promise<T>;
  /** Cổng tạo session theo project (T-12-18); bỏ trống = không chặn gì ngoài `project_required`. */
  projectGate?: ProjectGate;
  /**
   * Cổng của workflow người dùng (F05 R2b, T-05-25): bản khác lần app lưu hay xác nhận gần nhất → `trust_required`. Có cả khi session
   * không có project. Bỏ trống → không session nào chạy được workflow nguồn `user`.
   */
  userWorkflowGate?(req: { projectId: string | null; entry: WorkflowEntry; configAt?: string }): Promise<ApiFailure | null>;
  /**
   * Worktree của session (F10 R1, T-10-08): engine-host nối `adapters/git` (khoá repo dùng chung, thư mục worktrees).
   * Bỏ trống → session có base đã chốt không tạo được worktree (`workspace_error` khi chạy lần đầu).
   */
  worktrees?: SessionWorktreePort;
  /**
   * Git của session có worktree (F10 R4–R6, T-10-09): engine-host nối `adapters/git`. Có cùng `worktrees` → `ctx.git`
   * thật (`createGitGateway`); bỏ trống → `ctx.git` của `stepGateways` (ném `unsupported`).
   */
  sessionGit?: SessionGitPort;
  /** Thời gian chờ provider tự dừng sau khi huỷ lượt (mặc định `ABORT_GRACE_MS`); test đặt ngắn. */
  abortGraceMs?: number;
}

/**
 * Cổng tạo session theo project (F12 R2b, R2c; 02 §3.9b; F02 R7; F08 R6; T-12-18). `service-project` cài (đọc lại commit
 * cấu hình, tin cậy, ràng buộc nhóm, danh tính, `checks.yaml`), `engine-host` nối. Thứ tự: `trust_required` →
 * `requires_unmet` → `identity_missing` → `fieldErrors` của bước `check` (R6). Trả null = cho tạo.
 */
export interface ProjectGate {
  /** Chốt commit base (F10 R1, T-10-08): fetch gộp (Q-F10-1) → `base_unavailable`. null (chưa nối tiền kiểm) hoặc vắng → session không có worktree. */
  pin?(req: ProjectGatePinRequest): Promise<ProjectGatePinned>;
  /**
   * Kiểm phần chỉ session có worktree cần, ở base đã chốt: `namespace_missing` / `lfs_missing`. Lõi lưu kết quả ở
   * `sessions.workspace_pin_json`. Vắng → `pin` đã trả đủ `WorkspacePin`.
   */
  workspace?(req: { projectId: string; pin: SessionBasePin }): Promise<ProjectGatePinned<WorkspacePin>>;
  /** Kiểm bản workflow sắp chạy, mọi file `.aidev/` đọc ở `pinConfigSha(pin)`, không có `pin` thì ở `entry.configAt`. */
  check(req: ProjectGateCheckRequest): Promise<ApiFailure | null>;
}

/** PR mà session bắt đầu từ đó, chưa có commit cấu hình. */
export type PrTarget = Omit<PrStart, 'configSha'>;

/** Mở PR người dùng đã xem trước khi tạo session (F10 R17–R20): đọc lại ở GitHub, khác bản đã xem → ném `ApiFailure`. */
export interface PrSourcePort {
  open(req: { projectId: string; fromPr: FromPrInput }): Promise<OpenedPr>;
}

/** PR đã đọc lại một lần; các bước sau dùng đúng dữ liệu đó, không đọc GitHub nữa. */
export interface OpenedPr {
  target: PrTarget;
  /** Luật của R20 trên bản workflow sẽ chạy, chỉ biết được sau khi chốt commit cấu hình. Không được → ném `ApiFailure`. */
  check(workflow: Workflow): void;
  /** Giữ file chữ của PR thành bản nháp đính kèm (F18), trả mã. Lõi gọi sau mọi phép kiểm; tạo session hỏng thì lõi bỏ bản nháp. */
  keep(): Id;
}

export interface ProjectGatePinRequest {
  projectId: string;
  /** Tham số `base` của `session.create` (F10 R1). */
  base?: SessionBase | undefined;
  /** Bắt đầu từ một PR (F10 R18): base = điểm rẽ của PR, commit cấu hình = branch base của project. Commit cuối đã đổi → `conflict` / `pr_head_moved`. */
  fromPr?: PrTarget | undefined;
  /** Fork (F10 R8, T-10-12): base = commit này của session nguồn, không fetch (`base.branch` = branch base của nguồn). */
  forkSha?: string | undefined;
}

export interface ProjectGateCheckRequest {
  projectId: string;
  /** Nguồn (`source`) luôn có: workflow của project phải được tin cậy đúng nội dung (INV-21). */
  entry: WorkflowEntry;
  writes: boolean;
  pin: SessionBasePin | null;
}

/** Commit base đã chốt, chưa có phần chỉ worktree cần. */
export type SessionBasePin = Omit<WorkspacePin, 'user' | 'lfs' | 'submodules' | 'sparse'>;

/** Bị chặn, hoặc qua kèm base đã chốt (null khi chưa nối tiền kiểm workspace). */
export type ProjectGatePinned<P = SessionBasePin | null> = { blocked: ApiFailure } | { blocked: null; pin: P };

/** Worktree vừa tạo (`<AIDEV_HOME>/worktrees/<sessionId>`, branch `aidev/<user>/<seq>-<slug>`, F10 R1). */
export interface CreatedWorktree {
  path: string;
  branch: string;
  headSha: string;
  /** Gitdir đọc từ repo chính lúc tạo; mọi lệnh git sau trên worktree chạy với nó (`workspace-pin.ts`). */
  gitDir: string;
  durationMs: number;
}

/**
 * Port worktree của lõi (T-10-08). Lỗi có `code: 'config_error'` (vd. thiếu `git lfs`) → session `config_error`; lỗi khác
 * → `workspace_error`. `create` lỗi giữa chừng phải dọn phần vừa tạo để gọi lại được (`addWorktree` của adapter).
 */
export interface SessionWorktreePort {
  create(req: {
    repo: string;
    sessionId: string;
    seq: number;
    title: string;
    workflowId: string;
    pin: WorkspacePin;
    signal: AbortSignal;
  }): Promise<CreatedWorktree>;
  /** HEAD của worktree, chạy git với `gitDir` đã ghim. */
  readHead(req: { path: string; gitDir: string }): Promise<string>;
  /**
   * File đổi so với commit base đã chốt (`baseSha`, contracts `WorkspaceHandle.changedFiles`, Owner chốt 2026-12-18):
   * gồm commit đã có trên branch và thay đổi chưa commit (đã theo dõi sửa / xoá + file mới chưa theo dõi), đường dẫn
   * tương đối dấu `/`. Dùng cho bàn giao `continue_session` (F06 R15) và tóm tắt episode (F15 R3).
   */
  changedFiles(req: { path: string; gitDir: string; baseSha: string }): Promise<readonly string[]>;
  /**
   * Trạng thái nội dung của các file đổi so với `baseSha` (T-06-19): đường dẫn → SHA-256 nội dung hiện tại, `null` = đã
   * xoá. `steps/agent` so trước / sau lượt để ra file đổi TRONG lượt (`filesChanged`, `no_changes`). Vắng → lõi chỉ so
   * danh sách đường dẫn (không thấy file đã đổi từ trước bị sửa tiếp).
   */
  fileStates?(req: { path: string; gitDir: string; baseSha: string }): Promise<Readonly<Record<string, string | null>>>;
  /**
   * Chụp khoá cấu hình git nguy hiểm áp cho worktree ngay trước mỗi lượt agent (`PinnedGitWorkspacePort.captureConfig`).
   * Vượt trần của ảnh chụp (hơn 512 khoá nguy hiểm trong một file…) hay `commondir` sai → ném, lượt agent không chạy.
   */
  captureConfig(req: { path: string; gitDir: string }): Promise<GitConfigSnapshot>;
  /** Sau lượt agent: so với ảnh chụp, khôi phục config repo khi được, trả từng thay đổi (`changes` rỗng = không đổi). */
  enforceConfig(req: { path: string; gitDir: string; snapshot: GitConfigSnapshot }): Promise<GitConfigEnforceResult>;
  /** Trước bước chạy lệnh của project; hàm trả về gọi sau bước: null = địa chỉ `origin` không đổi, khác thì như `enforceConfig`. Vắng → không so. */
  watchOrigin?(req: { path: string; gitDir: string }): Promise<() => Promise<GitConfigEnforceResult | null>>;
}

const runtimes = new WeakMap<KernelServices, KernelRuntime>();

export function attachRuntime(services: KernelServices, rt: KernelRuntime): void {
  if (runtimes.has(services)) throw new Error('kernel: runtime đã gắn');
  runtimes.set(services, rt);
}

export function runtimeOf(services: KernelServices): KernelRuntime | undefined {
  return runtimes.get(services);
}
