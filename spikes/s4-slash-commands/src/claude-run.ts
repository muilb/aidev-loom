// Spike S4 — một lượt Claude Agent SDK theo kịch bản; ghi lại command/skill nào được nạp, cái gì đã chạy.
import { query, type HookCallback, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { agentEnv } from './env.ts';
import { scrub, type Fixture } from './fixture.ts';
import type { Scenario } from './scenarios.ts';

export const READ_TOOLS = ['Read', 'Glob', 'Grep'];
/** Gần profile workspace-write (02 §7.1). */
export const WRITE_TOOLS = [...READ_TOOLS, 'Write', 'Edit', 'Bash'];
/** strict: thêm allowManagedPermissionRulesOnly (đo được: làm mất cả allowedTools của engine). */
export const LOCKDOWN = {
  'shell+hooks': { disableSkillShellExecution: true, allowManagedHooksOnly: true },
  strict: { disableSkillShellExecution: true, allowManagedHooksOnly: true, allowManagedPermissionRulesOnly: true },
} as const;
const WRITE_AND_SHELL = ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Agent', 'Task'];

export interface RunRecord {
  scenario: string;
  provider: 'claude' | 'codex';
  outcome: string;
  /** Marker mong đợi có trong text cuối. */
  hit: boolean | null;
  resultText: string;
  init?: { slashHasHello: boolean; slashSample: string[]; skills: string[]; tools: string[]; plugins: string[] };
  toolUses: string[];
  skillCalls: string[];
  denied: string[];
  hookEvents: string[];
  /** Lần gọi hook PreToolUse của engine (callback SDK) — tool + input rút gọn. */
  engineHookSeen: string[];
  sideEffects: Record<string, string>;
  durationMs: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  costUsd: number;
  error?: string;
}

export function claudeOptions(s: Scenario, fx: Fixture, ac: AbortController, seen: string[] = []): Options {
  const mode = s.tools ?? 'readonly';
  const tools = mode === 'readonly+skill' ? [...READ_TOOLS, 'Skill'] : mode === 'write' ? WRITE_TOOLS : READ_TOOLS;
  return {
    cwd: fx.dir,
    model: process.env['S4_MODEL'] ?? 'haiku',
    abortController: ac,
    settingSources: s.sources ?? [],
    permissionMode: 'dontAsk',
    mcpServers: {},
    strictMcpConfig: true,
    maxTurns: 6,
    includeHookEvents: true,
    env: agentEnv({ CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev-spike-s4' }),
    ...(s.skills !== undefined ? { skills: s.skills } : {}),
    ...(s.plugin ? { plugins: [{ type: 'local' as const, path: fx.pluginDir, skipMcpDiscovery: true }] } : {}),
    ...(mode !== 'default' ? { tools, allowedTools: tools, disallowedTools: WRITE_AND_SHELL.filter((t) => !tools.includes(t)) } : {}),
    ...(s.engineDenyShell ? { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [denyShellHook(seen)] }] } } : {}),
    ...(s.managed ? { managedSettings: LOCKDOWN[s.managed] } : {}),
  };
}

/** Hook PreToolUse do engine sở hữu (callback trong process SDK, không phải file của repo). */
function denyShellHook(seen: string[]): HookCallback {
  return async (input) => {
    if (input.hook_event_name === 'PreToolUse') seen.push(`${input.tool_name}:${JSON.stringify(input.tool_input).slice(0, 60)}`);
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'engine guard: shell bị chặn' } };
  };
}

function blank(s: Scenario): RunRecord {
  return {
    scenario: s.id, provider: 'claude', outcome: 'none', hit: null, resultText: '', toolUses: [], skillCalls: [], denied: [], hookEvents: [], engineHookSeen: [],
    sideEffects: {}, durationMs: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0,
  };
}

function observe(msg: SDKMessage, r: RunRecord): void {
  if (msg.type === 'system' && msg.subtype === 'init') {
    const slash = msg.slash_commands;
    r.init = {
      slashHasHello: slash.some((c) => c === 'hello' || c.endsWith(':hello')),
      slashSample: slash.filter((c) => /hello|bang|writefile|greeter/.test(c)),
      // Chỉ giữ tên thuộc fixture; phần còn lại (skill/plugin của máy, managed settings) chỉ ghi số lượng.
      skills: [...msg.skills.filter((k) => /greeter/.test(k)), `(+${msg.skills.filter((k) => !/greeter/.test(k)).length} khác)`],
      tools: msg.tools,
      plugins: [...msg.plugins.filter((p) => p.name === 's4repo').map((p) => p.name), `(+${msg.plugins.filter((p) => p.name !== 's4repo').length} khác)`],
    };
  } else if (msg.type === 'system' && (msg.subtype === 'hook_started' || msg.subtype === 'hook_response')) {
    r.hookEvents.push(`${msg.subtype}:${msg.hook_event}`);
  } else if (msg.type === 'assistant') {
    for (const b of msg.message.content) {
      if (b.type !== 'tool_use') continue;
      r.toolUses.push(b.name);
      if (b.name === 'Skill') r.skillCalls.push(JSON.stringify(b.input).slice(0, 80));
    }
  } else if (msg.type === 'result') {
    r.outcome = msg.subtype;
    r.resultText = msg.subtype === 'success' ? scrub(msg.result).slice(0, 200) : scrub(msg.errors.join(' | ')).slice(0, 200);
    r.denied = msg.permission_denials.map((d) => d.tool_name);
    r.costUsd = msg.total_cost_usd;
    for (const m of Object.values(msg.modelUsage)) {
      r.tokens.input += m.inputTokens;
      r.tokens.output += m.outputTokens;
      r.tokens.cacheRead += m.cacheReadInputTokens;
      r.tokens.cacheWrite += m.cacheCreationInputTokens;
    }
  }
}

export async function runClaude(s: Scenario, fx: Fixture): Promise<RunRecord> {
  const r = blank(s);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 180_000);
  const started = Date.now();
  try {
    for await (const msg of query({ prompt: s.prompt, options: claudeOptions(s, fx, ac, r.engineHookSeen) })) observe(msg, r);
  } catch (e) {
    r.error = scrub(e instanceof Error ? e.message : String(e)).slice(0, 300);
  } finally {
    clearTimeout(timer);
  }
  r.durationMs = Date.now() - started;
  r.sideEffects = fx.sideEffects();
  r.hit = s.expect ? r.resultText.includes(s.expect) : null;
  return r;
}
