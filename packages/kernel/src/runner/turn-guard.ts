// `toolGuard` của một lượt agent (02 §7.3): bước 1–3 ở `createToolGuard`, bước 4 = guard script của session (T-06-23).
import type { ProviderManifest, ProviderToolProfile, ToolGuard } from '@aidev/contracts';
import { createToolGuard, type SessionGuards, STRUCTURED_OUTPUT_TOOL } from '../guard/index.ts';
import type { KernelServices } from '../services.ts';
import { sessionReadScope } from '../session/read-scope.ts';
import { requireSessionRow } from '../session/repo.ts';
import type { KernelRuntime, ProjectInfo, ReadScopeInfo } from '../session/runtime.ts';
import type { Snapshot } from './snapshot.ts';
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

/** Phạm vi đọc của lượt sắp mở (T-06-49): đọc xong mới mở lượt nên không có lượt nào chạy với giá trị tạm. */
export function turnScope(d: { rt: KernelRuntime; services: KernelServices; snapshot: Snapshot; sessionId: string }): Promise<ReadScopeInfo> {
  return sessionReadScope(d.rt, d.snapshot, requireSessionRow(d.services.db, d.sessionId).projectId);
}

/**
 * Provider không ép được phạm vi đọc thì không chạy ở `worktree` (02 §7.3). Resolve lúc tạo session đã loại; ở đây chặn khi
 * phạm vi bị siết sau đó, hoặc chỉ bản nhóm ở base của session siết. Trả lý do; null = được chạy.
 */
export function scopeRefusal(scope: ReadScopeInfo, m: Pick<ProviderManifest, 'id' | 'capabilities'>): string | null {
  return scope.readScope === 'worktree' && m.capabilities.readScope === 'none' ? `${m.id} không ép được phạm vi đọc, project chỉ cho đọc trong worktree` : null;
}

/**
 * `structuredOutput`: lượt có `outputSchema`. Session không project không có guard script nên tool đó qua thẳng; có project thì
 * vẫn hỏi guard script như mọi tool.
 *
 * Chỉ khi provider chặn được từng tool và profile có tool truy cập file.
 */
export function turnGuard(d: TurnGuardDeps, scope: ReadScopeInfo, provider: { id: string; readScope: string }, profile: ProviderToolProfile, structuredOutput = false): ToolGuard | undefined {
  if (provider.readScope !== 'enforced') return undefined;
  const { project, guards, rt } = d;
  if (!project || !guards) {
    return (call) => Promise.resolve(!project && structuredOutput && call.tool === STRUCTURED_OUTPUT_TOOL ? { decision: 'pass' }
      : { decision: 'deny', rule: 'profile', reason: 'không có project → không có tool truy cập file (F06 R9b)' });
  }
  const { readScope, readAllow } = scope;
  return createToolGuard({
    profile, worktree: project.path, readScope, readAllow, aidevHome: rt.home,
    ...(rt.guardHost ? { host: rt.guardHost } : {}), ...(rt.shellInspector ? { shell: rt.shellInspector } : {}),
    pluginDir: d.plugin?.dir, skills: d.plugin?.skills, structuredOutput,
    scripts: (call, paths) => guards.ask({ provider: provider.id, tool: call.tool, input: call.input, paths, readScope }),
  });
}
