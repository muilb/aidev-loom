// Phụ thuộc của luồng phiên + chat mà `KernelServices` (db, events, bus, now) chưa có: workflow built-in, project,
// resolve agent (luồng B, F12 T-12-05), … Engine-host gắn một lần lúc khởi động bằng `attachRuntime(services, rt)`;
// chưa gắn → module không đăng ký handler (engine chỉ có `ping`). Kernel chỉ biết interface (01 §3.1).
import type { AgentRef, AgentStep, Locale, ResolveSkipReason, StepGatewayAt, StepGateways, Workflow, WorkflowSource } from '@aidev/contracts';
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
  /** `limits.maxPerProject` (02 §14.1); vắng = mặc định 2. */
  maxPerProject?(): number;
  locale(): Locale;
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
  /** Thời gian chờ provider tự dừng sau khi huỷ lượt (mặc định `ABORT_GRACE_MS`); test đặt ngắn. */
  abortGraceMs?: number;
}

const runtimes = new WeakMap<KernelServices, KernelRuntime>();

export function attachRuntime(services: KernelServices, rt: KernelRuntime): void {
  if (runtimes.has(services)) throw new Error('kernel: runtime đã gắn');
  runtimes.set(services, rt);
}

export function runtimeOf(services: KernelServices): KernelRuntime | undefined {
  return runtimes.get(services);
}
