/**
 * S2 — hook `PreToolUse` dạng callback của Agent SDK, do engine sở hữu (02 §7.3).
 * Qua hết chuỗi → trả `{}` (không quyết định) để các lớp sau của Claude Code (`permissions.deny`, `allowedTools` +
 * `dontAsk`) vẫn áp dụng; chỉ trả `permissionDecision: 'deny'` khi chặn. Matcher `onFailure: 'block'` → callback ném
 * lỗi / timeout thì tool bị chặn (INV-14).
 */
import fs from 'node:fs';
import os from 'node:os';
import type { HookCallbackMatcher, HookJSONOutput, HookInput } from '@anthropic-ai/claude-agent-sdk';
import { evaluateStatic, type ChainConfig, type Verdict } from './chain.ts';
import { runGuards, type GuardSpec, type PersistentGuard } from './guards.ts';
import type { PathEnv } from './paths.ts';

export interface HookRecord {
  tool: string;
  input: unknown;
  verdict: Verdict | { decision: 'deny'; layer: 'guard'; reason: string; guard?: string };
  staticMs: number;
  guardMs: number;
  totalMs: number;
}

export interface HookOptions {
  cfg: ChainConfig;
  guards: GuardSpec[];
  persistent: Map<string, PersistentGuard>;
  parallelGuards?: boolean;
  /** Ghi nhận mỗi quyết định (event `tool_blocked` ở engine thật). */
  onRecord?: (r: HookRecord) => void;
  /** Ép trả `allow` tường minh thay vì `{}` — chỉ để thí nghiệm thứ tự với `permissions.deny`. */
  explicitAllow?: boolean;
  sessionId?: string;
}

export function pathEnvFor(cwd: string): PathEnv {
  return { cwd, home: os.homedir(), computerName: process.env['COMPUTERNAME'], realpath: (p) => fs.realpathSync.native(p) };
}

function deny(reason: string): HookJSONOutput {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
}

export function createGuardHook(o: HookOptions): HookCallbackMatcher {
  const cb = async (input: HookInput): Promise<HookJSONOutput> => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const t0 = performance.now();
    const env = pathEnvFor(input.cwd || o.cfg.worktree);
    const v = evaluateStatic(o.cfg, input.tool_name, input.tool_input, env);
    const t1 = performance.now();
    const rec = (verdict: HookRecord['verdict'], t2: number) =>
      o.onRecord?.({ tool: input.tool_name, input: input.tool_input, verdict, staticMs: t1 - t0, guardMs: t2 - t1, totalMs: t2 - t0 });
    if (v.decision === 'deny') {
      rec(v, t1);
      return deny(`[aidev ${v.layer}] ${v.reason}`);
    }
    const g = await runGuards(
      o.guards,
      {
        event: 'pre_tool',
        provider: 'claude',
        tool: input.tool_name,
        input: input.tool_input,
        paths: v.paths,
        cwd: input.cwd,
        worktree: o.cfg.worktree,
        sessionId: o.sessionId ?? input.session_id,
        projectPath: o.cfg.worktree,
        readScope: o.cfg.readScope,
      },
      o.persistent,
      o.parallelGuards,
    );
    const t2 = performance.now();
    if (g.verdict.decision === 'deny') {
      const gv = { decision: 'deny' as const, layer: 'guard' as const, reason: g.verdict.reason, ...(g.guard ? { guard: g.guard } : {}) };
      rec(gv, t2);
      return deny(`[aidev guard ${g.guard ?? ''}] ${g.verdict.reason}`);
    }
    rec(v, t2);
    if (o.explicitAllow) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'aidev: qua chuỗi' } };
    return {};
  };
  return { hooks: [cb], timeout: 15, onFailure: 'block' };
}
