// AgentRunInput → Options của Claude Agent SDK. Adapter là nơi DUY NHẤT biết option SDK (02 §5).
// Ghi chú SDK từ PoC (README §2), đối chiếu 0.3.337: xem docs/spikes/S9-provider-registry.md.
import type { HookCallbackMatcher, HookJSONOutput, Options, PreToolUseHookInput } from '@anthropic-ai/claude-agent-sdk';
import { pickAgentEnv, redactSecrets, type AgentRunInput } from '@aidev/contracts';
import { CLAUDE_AUTH_ENV, claudeToolSet } from './manifest.ts';

/** Tool nội bộ mà Claude Code thêm khi có `outputFormat` (thấy trong `system/init.tools`). */
export const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

/** Quyết định của lớp guard do engine sở hữu (02 §7.3). Provider chỉ là nơi cắm vào hook `PreToolUse`. */
export interface ToolGuardDecision {
  decision: 'allow' | 'deny';
  rule?: string;
  reason?: string;
}
export type ToolGuard = (call: { tool: string; input: unknown; id: string; cwd: string }) => Promise<ToolGuardDecision>;

export interface ClaudeOptionsContext {
  abortController: AbortController;
  /** Hook chặn một tool call → provider phát `tool_blocked`. */
  onBlocked(b: { id: string; name: string; rule: string; reason: string }): void;
  stderr(chunk: string): void;
  /** Env nguồn (mặc định process.env) — chỉ giữ allowlist. */
  env: Readonly<Record<string, string | undefined>>;
  /** Biến thêm được phép (project settings, hoặc biến hệ thống mà Claude Code trên Windows cần — xem S9). */
  envAllow: readonly string[];
  guard?: ToolGuard;
  pathToClaudeCodeExecutable?: string;
}

/** Hook PreToolUse: lớp 1 của chuỗi 02 §7.3 (tool profile), rồi guard của engine nếu có. Fail-closed. */
export function preToolUseHook(input: AgentRunInput, ctx: ClaudeOptionsContext): HookCallbackMatcher {
  // `outputFormat` của SDK chạy qua tool nội bộ `StructuredOutput` — chặn nó là mất structured output (S9, đo thật).
  const allowed = new Set([...claudeToolSet(input.profile).tools, ...(input.outputSchema ? [STRUCTURED_OUTPUT_TOOL] : [])]);
  const deny = (id: string, name: string, rule: string, reason: string): HookJSONOutput => {
    const r = redactSecrets(reason);
    ctx.onBlocked({ id, name, rule, reason: r });
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r } };
  };
  const hook = async (raw: unknown, toolUseId: string | undefined): Promise<HookJSONOutput> => {
    const h = raw as PreToolUseHookInput;
    const id = h.tool_use_id || toolUseId || '';
    if (!allowed.has(h.tool_name)) return deny(id, h.tool_name, 'profile', `tool ${h.tool_name} không thuộc profile ${input.profile}`);
    if (ctx.guard) {
      const d = await ctx.guard({ tool: h.tool_name, input: h.tool_input, id, cwd: input.cwd });
      if (d.decision === 'deny') return deny(id, h.tool_name, d.rule ?? 'guard', d.reason ?? 'guard deny');
    }
    return {};
  };
  return { hooks: [hook], timeout: 15, onFailure: 'block' };
}

export function buildClaudeOptions(input: AgentRunInput, ctx: ClaudeOptionsContext): Options {
  const { tools, disallowedTools } = claudeToolSet(input.profile);
  return {
    cwd: input.cwd,
    abortController: ctx.abortController,
    model: input.model,
    ...(input.effort ? { effort: input.effort } : {}),
    maxTurns: input.limits.maxTurns,
    // Không người trông: không bao giờ hỏi; ngoài allowedTools là bị từ chối. Không dùng bypassPermissions.
    permissionMode: 'dontAsk',
    permissionPrompts: 'none',
    tools,
    allowedTools: tools,
    disallowedTools,
    mcpServers: {},
    strictMcpConfig: true,
    // 02 §7.3: engine sở hữu hook; không nạp settings/hook của repo hay của user. Slash command / CLAUDE.md: S4.
    settingSources: [],
    hooks: { PreToolUse: [preToolUseHook(input, ctx)] },
    // F06 R13: preset + append cố định; phần động (cwd, git status, ngày) chuyển xuống message đầu để giữ cache.
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      excludeDynamicSections: true,
      ...(input.systemAppend ? { append: input.systemAppend } : {}),
    },
    ...(input.outputSchema ? { outputFormat: { type: 'json_schema', schema: input.outputSchema } } : {}),
    ...(input.resumeSessionId ? { resume: input.resumeSessionId } : {}),
    env: { ...pickAgentEnv(ctx.env, [...CLAUDE_AUTH_ENV, ...ctx.envAllow]), CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev' },
    stderr: ctx.stderr,
    ...(ctx.pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: ctx.pathToClaudeCodeExecutable } : {}),
  };
}
