// Phụ thuộc của luồng phiên + chat mà `KernelServices` (db, events, bus, now) chưa có: workflow built-in, project,
// resolve agent (luồng B, F12 T-12-05), … Engine-host gắn một lần lúc khởi động bằng `attachRuntime(services, rt)`;
// chưa gắn → module không đăng ký handler (engine chỉ có `ping`). Kernel chỉ biết interface (01 §3.1).
import type { AgentRef, AgentStep, ResolveSkipReason, Workflow, WorkflowSource } from '@aidev/contracts';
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

export interface KernelRuntime {
  workflows: WorkflowLookup;
  projects: ProjectLookup;
  agents: AgentResolver;
}

const runtimes = new WeakMap<KernelServices, KernelRuntime>();

export function attachRuntime(services: KernelServices, rt: KernelRuntime): void {
  if (runtimes.has(services)) throw new Error('kernel: runtime đã gắn');
  runtimes.set(services, rt);
}

export function runtimeOf(services: KernelServices): KernelRuntime | undefined {
  return runtimes.get(services);
}
