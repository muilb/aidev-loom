// `toolGuard` của một lượt agent (02 §7.3): bước 1–3 ở `createToolGuard`, bước 4 = guard script của session (T-06-23).
import type { ProviderToolProfile, ToolGuard } from '@aidev/contracts';
import { createToolGuard, type SessionGuards } from '../guard/index.ts';
import type { KernelRuntime, ProjectInfo } from '../session/runtime.ts';
import type { TurnPlugin } from './turn-plugin.ts';

export interface TurnGuardDeps {
  rt: KernelRuntime;
  project: ProjectInfo | null;
  /** Guard script của lần chạy session; null = session không project (mọi tool đã bị chặn). */
  guards: SessionGuards | null;
  /** Plugin của lượt (T-06-27): chỉ mở quyền đọc đúng thư mục của snapshot đang dùng. */
  plugin?: TurnPlugin;
}

/** Biên của hook ngoài tổng timeout guard script (02 §7.1): bước 1–3 và chuyển đổi, bằng mặc định của provider. */
export const TOOL_GUARD_MARGIN_SEC = 15;

/** Chỉ khi provider chặn được từng tool và profile có tool truy cập file. */
export function turnGuard(d: TurnGuardDeps, provider: { id: string; readScope: string }, profile: ProviderToolProfile): ToolGuard | undefined {
  if (provider.readScope !== 'enforced') return undefined;
  const { project, guards, rt } = d;
  if (!project || !guards) return () => Promise.resolve({ decision: 'deny', rule: 'profile', reason: 'không có project → không có tool truy cập file (F06 R9b)' });
  const readScope = project.readScope ?? 'worktree';
  return createToolGuard({
    profile, worktree: project.path, readScope, readAllow: project.readAllow, aidevHome: rt.home,
    ...(rt.guardHost ? { host: rt.guardHost } : {}), ...(rt.shellInspector ? { shell: rt.shellInspector } : {}),
    pluginDir: d.plugin?.dir, skills: d.plugin?.skills,
    scripts: (call, paths) => guards.ask({ provider: provider.id, tool: call.tool, input: call.input, paths, readScope }),
  });
}
