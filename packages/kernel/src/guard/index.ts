// kernel/guard — `toolGuard` Phase 1 (F06 T-06-04, 02 §7.3, ADR-002): profile → danh sách nhạy cảm → readScope.
// Engine truyền hàm này qua `AgentRunInput.toolGuard`; provider chặn được từng tool (`readScope: 'enforced'`) gọi nó
// trước mỗi lần gọi tool và phát `tool_blocked` khi bị deny. Guard script của người dùng là Phase 2.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderToolProfile, ToolGuard } from '@aidev/contracts';
import type { KernelRouter } from '../services.ts';
import { evaluateStatic, type ReadScope } from './chain.ts';
import { buildDenyRules } from './deny-rules.ts';
import type { PathEnv } from './paths.ts';
import { buildSensitiveSet } from './sensitive.ts';
import type { ShellInspector } from './shell-port.ts';

export type { ShellDialect, ShellInspection, ShellInspector } from './shell-port.ts';

/** Đăng ký handler command / query của module (README §5). Guard Phase 1 không có handler (nút "Thử guard" là Phase 2). */
export function registerGuardHandlers(_router: KernelRouter): void {}

/** Môi trường máy cho guard; test tiêm `realpath` giả. */
export interface GuardHost {
  home: string;
  appData: string;
  computerName?: string;
  realpath(p: string): string;
  /** Tên các mục trong thư mục (rule deny `<AIDEV_HOME>` khi worktree nằm trong, T-06-28); vắng = không liệt kê. */
  listDir?(p: string): string[];
}

export function hostGuardEnv(): GuardHost {
  const home = os.homedir();
  const computerName = process.env['COMPUTERNAME'];
  return {
    home,
    appData: process.env['APPDATA'] ?? path.join(home, 'AppData', 'Roaming'),
    ...(computerName ? { computerName } : {}),
    realpath: (p) => fs.realpathSync.native(p),
    listDir: (p) => fs.readdirSync(p),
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
}

/** Dựng `ToolGuard` cho một lượt. Lỗi bất ngờ khi kiểm → deny (fail-closed, INV-14). */
export function createToolGuard(o: ToolGuardOptions): ToolGuard {
  const host = o.host ?? hostGuardEnv();
  const env: PathEnv = {
    cwd: o.worktree, home: host.home, realpath: (p) => host.realpath(p), ...(host.computerName ? { computerName: host.computerName } : {}),
  };
  const sensitive = buildSensitiveSet({ home: host.home, appData: host.appData, aidevHome: o.aidevHome, worktree: o.worktree }, env);
  const cfg = {
    profile: o.profile, worktree: o.worktree, readScope: o.readScope ?? 'worktree', readAllow: o.readAllow ?? [], sensitive,
    ...(o.shell ? { shell: o.shell } : {}),
  };
  return (call) => {
    try {
      const v = evaluateStatic(cfg, call.tool, call.input, env);
      return Promise.resolve(v.decision === 'allow' ? { decision: 'pass' } : { decision: 'deny', rule: v.layer, reason: v.reason });
    } catch (err) {
      return Promise.resolve({ decision: 'deny', rule: 'parse', reason: `guard lỗi: ${err instanceof Error ? err.message : String(err)}` });
    }
  };
}

/**
 * Rule deny `Read(…)` / `Edit(…)` của provider cho một lượt (T-06-28, 02 §7.3 bước 2 lớp 1): cùng nguồn danh sách nhạy
 * cảm với `createToolGuard`. Lỗi bất ngờ → ném (lõi coi như lỗi lượt, không chạy agent thiếu lớp này).
 */
export function createDenyRules(o: { worktree: string; aidevHome: string; host?: GuardHost; warn?: (message: string) => void }): string[] {
  const host = o.host ?? hostGuardEnv();
  const roots = { home: host.home, appData: host.appData, aidevHome: o.aidevHome, worktree: o.worktree };
  return buildDenyRules(roots, o.warn ? { ...host, warn: o.warn } : host);
}
