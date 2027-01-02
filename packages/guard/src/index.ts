// @aidev/guard — `toolGuard` Phase 1 (F06 T-06-04, 02 §7.3, ADR-002): profile → danh sách nhạy cảm → readScope.
// Engine truyền hàm này qua `AgentRunInput.toolGuard`; provider chặn được từng tool (`readScope: 'enforced'`) gọi nó
// trước mỗi lần gọi tool và phát `tool_blocked` khi bị deny. Guard script của người dùng (bước 4): `scripts.ts`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderToolProfile, ToolGuard, ToolGuardDecision } from '@aidev/contracts';
import { evaluateStatic, type ReadScope } from './chain.ts';
import { buildDenyRules } from './deny-rules.ts';
import type { PathEnv, PathRules } from './path-rules.ts';
import { windowsPaths } from './paths.ts';
import { linuxPaths } from './paths-linux.ts';
import { buildSensitiveSet } from './sensitive.ts';
import type { ShellInspector } from './shell-port.ts';

export { createSessionGuards, GUARD_GRACE_MS } from './scripts.ts';
export type {
  GuardCall, GuardInput, GuardScriptHost, GuardSpec, GuardTrust, GuardVerdict, SessionGuards, SessionGuardsOptions, SnapshotGuard,
} from './scripts.ts';
export { sensitiveName, sensitiveRepoPath } from './sensitive.ts';
export { STRUCTURED_OUTPUT_TOOL } from './chain.ts';
export type { ShellDialect, ShellInspection, ShellInspector } from './shell-port.ts';

/** Môi trường máy cho guard; test tiêm `realpath` giả. */
export interface GuardHost {
  home: string;
  appData: string;
  computerName?: string;
  realpath(p: string): string;
  /** Đích của liên kết (xem `PathEnv`); luật Linux cần, luật Windows không dùng. */
  readLink?(p: string): string | null;
  /** Luật đường dẫn của hệ điều hành; vắng = luật Windows. */
  rules?: PathRules;
  /** Tên các mục trong thư mục (rule deny `<AIDEV_HOME>` khi worktree nằm trong, T-06-28); vắng = không liệt kê. */
  listDir?(p: string): string[];
}

/** Liên kết → đích; có mà không phải liên kết → `null`; không đọc được (không tồn tại, thiếu quyền) → ném lỗi. */
function readLink(p: string): string | null {
  return fs.lstatSync(p).isSymbolicLink() ? fs.readlinkSync(p) : null;
}

/** `platform` do `engine-host` truyền (ADR-049). Vắng = luật Windows. */
export function hostGuardEnv(platform: NodeJS.Platform = 'win32'): GuardHost {
  const home = os.homedir();
  const computerName = process.env['COMPUTERNAME'];
  return {
    home,
    appData: process.env['APPDATA'] ?? path.join(home, 'AppData', 'Roaming'),
    ...(computerName ? { computerName } : {}),
    realpath: (p) => fs.realpathSync.native(p),
    listDir: (p) => fs.readdirSync(p),
    ...(platform === 'linux' ? { readLink, rules: linuxPaths } : {}),
  };
}

export interface ToolGuardOptions {
  profile: ProviderToolProfile;
  /** Worktree của session; chat = thư mục project (F06 R9b). */
  worktree: string;
  readScope?: ReadScope;
  readAllow?: readonly string[];
  /** `<AIDEV_HOME>` — nhạy cảm trừ worktree của chính session. */
  aidevHome: string;
  host?: GuardHost;
  /** Bộ kiểm lệnh shell (T-06-25); vắng → Bash / PowerShell bị chặn. */
  shell?: ShellInspector;
  /** Thư mục plugin của snapshot mà lượt đang dùng (T-06-27): được đọc, không được ghi. */
  pluginDir?: string | undefined;
  /** Lượt có tool `Skill`. */
  skills?: boolean | undefined;
  /** Lượt có `outputSchema`: cho tool nội bộ `StructuredOutput`. */
  structuredOutput?: boolean | undefined;
  /** Bước 4: guard script của session, chỉ gọi khi bước 1–3 cho qua; `paths` = đường dẫn đã resolve. Vắng = không có bước 4. */
  scripts?(call: { tool: string; input: unknown }, paths: readonly string[]): Promise<ToolGuardDecision>;
}

/** Dựng `ToolGuard` cho một lượt. Lỗi bất ngờ khi kiểm → deny (fail-closed, INV-14). */
export function createToolGuard(o: ToolGuardOptions): ToolGuard {
  const host = o.host ?? hostGuardEnv();
  const env: PathEnv = {
    cwd: o.worktree, home: host.home, realpath: (p) => host.realpath(p), ...(host.computerName ? { computerName: host.computerName } : {}),
    ...(host.readLink ? { readLink: (p: string) => host.readLink?.(p) ?? null } : {}), ...(host.rules ? { rules: host.rules } : {}),
  };
  const sensitive = buildSensitiveSet({ home: host.home, appData: host.appData, aidevHome: o.aidevHome, worktree: o.worktree }, env);
  // Chốt đường dẫn thật ngay lúc mở lượt: thư mục bị thay bằng link giữa lượt thì đích mới không được mở theo.
  const plugin = o.pluginDir === undefined ? null : (host.rules ?? windowsPaths).canonicalize(o.pluginDir, env);
  const cfg = {
    profile: o.profile, worktree: o.worktree, readScope: o.readScope ?? 'worktree', readAllow: o.readAllow ?? [], sensitive,
    ...(o.shell ? { shell: o.shell } : {}), ...(plugin?.ok ? { pluginKey: plugin.key } : {}), ...(o.skills ? { skills: true } : {}),
    ...(o.structuredOutput ? { structuredOutput: true } : {}),
  };
  return async (call) => {
    try {
      const v = evaluateStatic(cfg, call.tool, call.input, env);
      if (v.decision === 'deny') return { decision: 'deny', rule: v.layer, reason: v.reason };
      return o.scripts ? await o.scripts(call, v.paths) : { decision: 'pass' };
    } catch (err) {
      return { decision: 'deny', rule: 'parse', reason: `guard lỗi: ${err instanceof Error ? err.message : String(err)}` };
    }
  };
}

/**
 * Rule deny `Read(…)` / `Edit(…)` của provider cho một lượt (T-06-28, 02 §7.3 bước 2 lớp 1): cùng nguồn danh sách nhạy
 * cảm với `createToolGuard`. Lỗi bất ngờ → ném (lõi coi như lỗi lượt, không chạy agent thiếu lớp này).
 */
export function createDenyRules(o: { worktree: string; aidevHome: string; pluginDir?: string | undefined; host?: GuardHost; warn?: (message: string) => void }): string[] {
  const host = o.host ?? hostGuardEnv();
  const roots = { home: host.home, appData: host.appData, aidevHome: o.aidevHome, worktree: o.worktree };
  return buildDenyRules(roots, o.warn ? { ...host, warn: o.warn } : host, o.pluginDir);
}
