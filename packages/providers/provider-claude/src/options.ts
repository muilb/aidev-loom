// AgentRunInput → Options của Claude Agent SDK. Adapter là nơi DUY NHẤT biết option SDK (02 §5).
// Ghi chú SDK từ PoC (README §2), đối chiếu 0.3.337: xem docs/spikes/S9-provider-registry.md.
import type { HookCallbackMatcher, HookJSONOutput, Options, PreToolUseHookInput } from '@anthropic-ai/claude-agent-sdk';
import { pickAgentEnv, redactSecrets, type AgentRunInput } from '@aidev/contracts';
import { CLAUDE_AUTH_ENV, claudeToolSet } from './manifest.ts';

/** Tool nội bộ mà Claude Code thêm khi có `outputFormat` (thấy trong `system/init.tools`). */
export const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

/** Số lần CLI tự thử lại structured output (02 §5, ADR-003). */
export const MAX_STRUCTURED_OUTPUT_RETRIES = 2;

export interface ClaudeOptionsContext {
  abortController: AbortController;
  /** Hook chặn một tool call → provider phát `tool_blocked`. */
  onBlocked(b: { id: string; name: string; rule: string; reason: string; input: unknown; guard?: string }): void;
  stderr(chunk: string): void;
  /** Env nguồn (mặc định process.env) — chỉ giữ allowlist. */
  env: Readonly<Record<string, string | undefined>>;
  /** Biến thêm được phép (project settings, hoặc biến hệ thống mà Claude Code trên Windows cần — xem S9). */
  envAllow: readonly string[];
  pathToClaudeCodeExecutable?: string;
}

/** Timeout mặc định của hook (giây) khi engine không truyền `toolGuardTimeoutSec` (không có guard script). */
const HOOK_TIMEOUT_SEC = 15;

/**
 * Hook PreToolUse (02 §7.3, ADR-002): kiểm profile, rồi `input.toolGuard` của engine nếu có. Fail-closed
 * (`onFailure: 'block'`). Không bao giờ trả `allow`: qua hết → `{}` để Claude Code áp tiếp rule deny.
 */
export function preToolUseHook(input: AgentRunInput, ctx: ClaudeOptionsContext): HookCallbackMatcher {
  // `outputFormat` của SDK chạy qua tool nội bộ `StructuredOutput` — chặn nó là mất structured output (S9, đo thật).
  const allowed = new Set([...claudeToolSet(input.profile).tools, ...(input.outputSchema ? [STRUCTURED_OUTPUT_TOOL] : [])]);
  const deny = (h: PreToolUseHookInput, id: string, rule: string, reason: string, guard?: string): HookJSONOutput => {
    const r = redactSecrets(reason);
    ctx.onBlocked({ id, name: h.tool_name, rule, reason: r, input: h.tool_input, ...(guard ? { guard } : {}) });
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r } };
  };
  const hook = async (raw: unknown, toolUseId: string | undefined): Promise<HookJSONOutput> => {
    const h = raw as PreToolUseHookInput;
    const id = h.tool_use_id || toolUseId || '';
    if (!allowed.has(h.tool_name)) return deny(h, id, 'profile', `tool ${h.tool_name} không thuộc profile ${input.profile}`);
    if (input.toolGuard) {
      const d = await input.toolGuard({ tool: h.tool_name, input: h.tool_input });
      if (d.decision === 'deny') return deny(h, id, d.rule, d.reason, d.guard);
    }
    return {};
  };
  return { hooks: [hook], timeout: input.toolGuardTimeoutSec ?? HOOK_TIMEOUT_SEC, onFailure: 'block' };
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
    // 02 §7.3 bước 2 lớp 1 (T-06-28, ADR-002 lớp b): rule deny sinh từ danh sách nhạy cảm, qua `settings` (lớp flag) —
    // KHÔNG qua `managedSettings` (bị bỏ khi máy có managed settings của IT). Với tool file, Claude Code áp trước hook.
    ...(input.denyRules?.length ? { settings: { permissions: { deny: [...input.denyRules] } } } : {}),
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
    ...(input.persistSession !== undefined ? { persistSession: input.persistSession } : {}),
    env: {
      ...pickAgentEnv(ctx.env, [...CLAUDE_AUTH_ENV, ...ctx.envAllow]),
      CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev',
      // 02 §5, ADR-003: CLI tự thử lại structured output tối đa 2 lần (mặc định 5); engine thử thêm 1 lần bằng resume.
      MAX_STRUCTURED_OUTPUT_RETRIES: String(MAX_STRUCTURED_OUTPUT_RETRIES),
    },
    stderr: ctx.stderr,
    ...(ctx.pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: ctx.pathToClaudeCodeExecutable } : {}),
  };
}
