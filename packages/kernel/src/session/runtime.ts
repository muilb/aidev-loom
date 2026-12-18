// Phụ thuộc của luồng phiên + chat mà `KernelServices` (db, events, bus, now) chưa có: workflow built-in, project,
// resolve agent (luồng B, F12 T-12-05), … Engine-host gắn một lần lúc khởi động bằng `attachRuntime(services, rt)`;
// chưa gắn → module không đăng ký handler (engine chỉ có `ping`). Kernel chỉ biết interface (01 §3.1).
import type {
  AgentRef, AgentStep, ApiFailure, GuardDef, Locale, RoleDefinition, ResolveSkipReason, StepGatewayAt, StepGateways, TeamConstraints, TrustCommand, Workflow,
  WorkflowSource,
} from '@aidev/contracts';
import type { GuardHost, ShellInspector } from '../guard/index.ts';
import type { ProviderRegistry } from '../provider-registry.ts';
import type { FindingsPort } from '../runner/findings.ts';
import type { StepRegistry } from '../runner/step-type.ts';
import type { KernelServices } from '../services.ts';

export interface WorkflowEntry {
  workflow: Workflow;
  source: WorkflowSource;
}

/** Nguồn workflow theo thứ tự ưu tiên 02 §3.9 (built-in < user < project). */
export interface WorkflowLookup {
  get(id: string, projectId: string | null): WorkflowEntry | undefined;
}

export interface ProjectInfo {
  id: string;
  name: string;
  /** Thư mục project (đã chuẩn hoá). Chat đọc working tree hiện tại (F04 R1). */
  path: string;
  /** Đường dẫn được đọc thêm ngoài thư mục project (02 §7.3). */
  readAllow: readonly string[];
  /** Phạm vi đọc của project (02 §7.3); bỏ trống = `worktree` (mặc định). */
  readScope?: 'worktree' | 'unrestricted';
}

export interface ProjectLookup {
  get(id: string): ProjectInfo | undefined;
}

export interface ResolveSkip {
  ref: { provider: string; model: string };
  reason: ResolveSkipReason;
}

/** Kết quả `resolveAgent(role, ctx)` (02 §7.2): mục chọn + lý do bỏ qua các mục trước + phần còn lại của chuỗi. */
export type AgentResolution =
  | { ok: true; ref: AgentRef; skipped: ResolveSkip[]; rest: AgentRef[] }
  | { ok: false; skipped: ResolveSkip[] };

export interface AgentResolver {
  resolve(role: string, ctx: { projectId: string | null; spec?: AgentStep['with']['agent'] }): Promise<AgentResolution>;
}

/** Cài đặt app mà luồng phiên đọc (F12; Phase 1 do luồng B giữ). Đọc mỗi lần dùng để đổi có hiệu lực ngay. */
export interface RuntimeSettings {
  maxParallel(): number;
  /** `providers.<id>.maxConcurrent` (02 §5, F12 R8); vắng = mặc định 2. */
  maxConcurrent?(provider: string): number;
  /** `limits.maxPerProject` (02 §14.1); vắng = mặc định 2. */
  maxPerProject?(): number;
  locale(): Locale;
}

/** Khe snapshot (02 §3.10, `runner/snapshot.ts`): `plugin` / `policy` → khoá trong JSON cột workflow / policy; `memory*` → cột riêng. */
export type SnapshotSlotKey = 'plugin' | 'policy' | 'memoryVersions' | 'memoryConfig';

export interface SnapshotScope {
  projectId: string | null;
  entry: WorkflowEntry;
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
   * Đã nối thì mảng trả về (kể cả rỗng = không có guard) được ghi vào snapshot; tối đa `SNAPSHOT_GUARDS_MAX`, vượt → lỗi.
   * Chưa nối (Phase 1 / trước T-12-17) → `Snapshot.guards` là `null` = "chưa biết", không phải "không có guard".
   */
  guards?(scope: SnapshotScope): Promise<readonly GuardDef[]>;
  /** Định nghĩa vai trò tuỳ chỉnh (01 §3.3) trong số `roleIds` mà workflow dùng; vai trò base không trả. */
  customRoles?(scope: SnapshotScope, roleIds: readonly string[]): Promise<readonly RoleDefinition[]>;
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
  constraints(projectId: string): Promise<TeamConstraints>;
}

export interface KernelRuntime {
  /** `<AIDEV_HOME>` (01 §5.1): transcript ở `sessions/<id>/transcript/`. */
  home: string;
  /** Id executor của engine này (lease, 02 §14.1). */
  executorId: string;
  workflows: WorkflowLookup;
  projects: ProjectLookup;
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
  /** Vòng đời finding (02 §10.3, `service-review` cài — T-06-12); bỏ trống → `StepResult.findings` không ghi. */
  findings?: FindingsPort;
  /** Đăng ký việc dọn khi engine đóng (dừng lượt đang chạy). */
  onClose(fn: () => void): void;
  onError?(err: unknown): void;
  /** Môi trường máy cho `toolGuard` (home, %APPDATA%, realpath); bỏ trống = máy thật. Test tiêm bản giả. */
  guardHost?: GuardHost;
  /** Bộ kiểm lệnh shell cho bước shell của guard (T-06-25, `adapters/isolation`); bỏ trống → Bash / PowerShell bị chặn. */
  shellInspector?: ShellInspector;
  /**
   * Lọc đường dẫn bị `.gitignore` (tương đối, dấu `/`) cho `project.files` — engine-host gắn bằng adapter git
   * (`git check-ignore`). Bỏ trống → không lọc (chỉ bỏ `.git`).
   */
  gitIgnored?(root: string, paths: readonly string[]): Promise<ReadonlySet<string>>;
  /** Cổng tạo session theo project (T-12-18); bỏ trống = không chặn gì ngoài `project_required`. */
  projectGate?: ProjectGate;
  /** Thời gian chờ provider tự dừng sau khi huỷ lượt (mặc định `ABORT_GRACE_MS`); test đặt ngắn. */
  abortGraceMs?: number;
}

/**
 * Cổng tạo session theo project (F12 R2b, R2c; 02 §3.9b; F02 R7; F08 R6; T-12-18). `service-project` cài (đọc lại commit
 * cấu hình, tin cậy, ràng buộc nhóm, danh tính, `checks.yaml`), `engine-host` nối. Thứ tự: `trust_required` →
 * `requires_unmet` → `identity_missing` → `fieldErrors` của bước `check` (R6). Trả null = cho tạo.
 */
export interface ProjectGate {
  check(req: { projectId: string; workflow: Workflow; writes: boolean }): Promise<ApiFailure | null>;
}

const runtimes = new WeakMap<KernelServices, KernelRuntime>();

export function attachRuntime(services: KernelServices, rt: KernelRuntime): void {
  if (runtimes.has(services)) throw new Error('kernel: runtime đã gắn');
  runtimes.set(services, rt);
}

export function runtimeOf(services: KernelServices): KernelRuntime | undefined {
  return runtimes.get(services);
}
