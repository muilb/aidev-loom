// AgentRunInput → Options của Claude Agent SDK. Adapter là nơi DUY NHẤT biết option SDK (02 §5).
// Ghi chú SDK từ PoC (README §2), đối chiếu 0.3.337: xem docs/spikes/S9-provider-registry.md.
import fs from 'node:fs';
import path from 'node:path';
import type { HookCallbackMatcher, HookJSONOutput, Options, PreToolUseHookInput } from '@anthropic-ai/claude-agent-sdk';
import { pickAgentEnv, redactSecrets, type AgentRunInput } from '@aidev/contracts';
import { CLAUDE_AUTH_ENV, claudeToolSet } from './manifest.ts';

/** Tool nội bộ mà Claude Code thêm khi có `outputFormat` (thấy trong `system/init.tools`). */
export const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

/** Tool gọi skill; chỉ có trong ngữ cảnh khi bước bật `skills` (02 §7.1). */
export const SKILL_TOOL = 'Skill';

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
  /** Thư mục cấu hình riêng của aidev + thư mục đăng nhập của dev (F06 R17, T-06-47); vắng → CLI dùng mặc định. */
  dirs?: ClaudeDirs;
}

export interface ClaudeDirs {
  /** `<AIDEV_HOME>/claude`: `CLAUDE_CONFIG_DIR` của CLI (file phiên, `.claude.json`, backup). */
  configDir: string;
  /** Thư mục đăng nhập Claude của dev: `CLAUDE_SECURESTORAGE_CONFIG_DIR` (CLI đọc / ghi `.credentials.json` ở đây). */
  loginDir: string;
}

/** Biến env do adapter đặt khi chạy với thư mục cấu hình riêng (F06 R17, H8, S1). */
export const CLAUDE_DIR_ENV = ['CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY'] as const;

/**
 * Đặt thư mục cấu hình / đăng nhập vào env của process CLI. Bỏ trước mọi khoá trùng tên khác hoa thường (env Windows
 * không phân biệt hoa thường; `envAllow` của project có thể mang `claude_config_dir`), để giá trị của adapter luôn thắng.
 * `CLAUDE_SECURESTORAGE_CONFIG_DIR` chưa có trong tài liệu SDK: nâng SDK phải chạy lại test contract và kiểm thật (ADR-001).
 */
export function withClaudeDirs(env: Record<string, string>, dirs: ClaudeDirs | undefined): Record<string, string> {
  if (!dirs) return env;
  const drop = new Set<string>(CLAUDE_DIR_ENV);
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !drop.has(k.toUpperCase())));
  return {
    ...out,
    CLAUDE_CONFIG_DIR: dirs.configDir,
    CLAUDE_SECURESTORAGE_CONFIG_DIR: dirs.loginDir,
    // aidev có memory riêng (F15); không tắt thì `persistSession: false` vẫn tạo `memory/` (S1).
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  };
}

/**
 * Lớp 2 chống shell nhúng và hook ngoài (02 §7.3, ADR-004 §3): luôn truyền. KHÔNG thêm `allowManagedPermissionRulesOnly` (mất
 * `allowedTools` của engine, S4). Máy có managed settings của IT có thể bỏ lớp này; lớp làm sạch snapshot vẫn giữ.
 */
const LOCKDOWN = { disableSkillShellExecution: true, allowManagedHooksOnly: true } as const;

/** Tên plugin trong manifest của snapshot (engine ghi): tiền tố của mọi lệnh / skill. Không đọc được → ném, lượt không chạy. */
export function pluginName(dir: string): string {
  const { name } = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')) as { name?: unknown };
  if (typeof name !== 'string' || name === '') throw new Error('plugin.json của snapshot không có name');
  return name;
}

/**
 * Skill mà lượt được dùng, theo tên mà tool `Skill` nhận: `<plugin>:<thư mục>`, ký tự ngoài `[a-zA-Z0-9_-]` thành `-` (Claude
 * Code 2.1.337). null = `skills: off` hoặc không có plugin → không có tool `Skill`.
 */
export interface SkillFilter {
  /** Giá trị option `skills` của SDK. */
  option: 'all' | string[];
  allows(input: unknown): boolean;
}
export function skillFilter(input: Pick<AgentRunInput, 'plugin' | 'skills'>): SkillFilter | null {
  const { plugin, skills } = input;
  if (!plugin || skills === undefined || skills === 'off' || skills.length === 0) return null;
  const prefix = `${pluginName(plugin.path)}:`;
  const names = typeof skills === 'string' ? null : skills.map((s) => prefix + s.replace(/[^a-zA-Z0-9_-]/g, '-'));
  return {
    option: names ?? 'all',
    allows(raw) {
      const name = (raw as { skill?: unknown } | null)?.skill;
      return typeof name === 'string' && (names ? names.includes(name) : name.startsWith(prefix));
    },
  };
}

/** Timeout mặc định của hook (giây) khi engine không truyền `toolGuardTimeoutSec` (không có guard script). */
const HOOK_TIMEOUT_SEC = 15;

/**
 * Hook PreToolUse (02 §7.3, ADR-002): kiểm profile, rồi `input.toolGuard` của engine nếu có. Fail-closed
 * (`onFailure: 'block'`). Không bao giờ trả `allow`: qua hết → `{}` để Claude Code áp tiếp rule deny.
 */
export function preToolUseHook(input: AgentRunInput, ctx: ClaudeOptionsContext, skills: SkillFilter | null = skillFilter(input)): HookCallbackMatcher {
  // `outputFormat` của SDK chạy qua tool nội bộ `StructuredOutput` — chặn nó là mất structured output (S9, đo thật).
  const allowed = new Set([...claudeToolSet(input.profile).tools, ...(skills ? [SKILL_TOOL] : []), ...(input.outputSchema ? [STRUCTURED_OUTPUT_TOOL] : [])]);
  const deny = (h: PreToolUseHookInput, id: string, rule: string, reason: string, guard?: string): HookJSONOutput => {
    const r = redactSecrets(reason);
    ctx.onBlocked({ id, name: h.tool_name, rule, reason: r, input: h.tool_input, ...(guard ? { guard } : {}) });
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r } };
  };
  const hook = async (raw: unknown, toolUseId: string | undefined): Promise<HookJSONOutput> => {
    const h = raw as PreToolUseHookInput;
    const id = h.tool_use_id || toolUseId || '';
    if (!allowed.has(h.tool_name)) return deny(h, id, 'profile', `tool ${h.tool_name} không thuộc profile ${input.profile}`);
    if (h.tool_name === SKILL_TOOL && !skills?.allows(h.tool_input)) {
      const names = typeof skills?.option === 'object' ? skills.option.join(', ') : 'mọi skill của repo';
      return deny(h, id, 'skills', `skill này không được bật ở bước; được dùng (tên đầy đủ): ${names}`);
    }
    if (input.toolGuard) {
      const d = await input.toolGuard({ tool: h.tool_name, input: h.tool_input });
      if (d.decision === 'deny') return deny(h, id, d.rule, d.reason, d.guard);
    }
    return {};
  };
  return { hooks: [hook], timeout: input.toolGuardTimeoutSec ?? HOOK_TIMEOUT_SEC, onFailure: 'block' };
}

/**
 * Hook PreCompact (F06 R16): nội dung cần giữ đi qua `systemMessage`, SDK bỏ qua `additionalContext` ở hook này (S1). Không dựng được
 * nội dung thì để SDK nén như thường: thiếu phần giữ lại vẫn hơn hỏng cả lượt.
 */
export function preCompactHook(note: () => Promise<string>): HookCallbackMatcher {
  const hook = (): Promise<HookJSONOutput> => note().then((systemMessage) => ({ systemMessage }), () => ({}));
  return { hooks: [hook], timeout: HOOK_TIMEOUT_SEC };
}

export function buildClaudeOptions(input: AgentRunInput, ctx: ClaudeOptionsContext): Options {
  const { tools, disallowedTools } = claudeToolSet(input.profile);
  const skills = skillFilter(input);
  const settings = {
    // 02 §7.3 bước 2 lớp 1 (T-06-28, ADR-002 lớp b): rule deny sinh từ danh sách nhạy cảm, qua `settings` (lớp flag) —
    // KHÔNG qua `managedSettings` (bị bỏ khi máy có managed settings của IT). Với tool file, Claude Code áp trước hook.
    ...(input.denyRules?.length ? { permissions: { deny: [...input.denyRules] } } : {}),
    // Chỉ skill của repo; skill đi kèm Claude Code không thuộc bước.
    ...(skills ? { disableBundledSkills: true } : {}),
  };
  return {
    cwd: input.cwd,
    abortController: ctx.abortController,
    model: input.model,
    ...(input.effort ? { effort: input.effort } : {}),
    maxTurns: input.limits.maxTurns,
    // Không người trông: không bao giờ hỏi; ngoài allowedTools là bị từ chối. Không dùng bypassPermissions.
    permissionMode: 'dontAsk',
    permissionPrompts: 'none',
    // `Skill` có trong ngữ cảnh nhưng không nằm trong `allowedTools` ở đây: option `skills` của SDK tự thêm `Skill` / `Skill(<tên>)`.
    tools: skills ? [...tools, SKILL_TOOL] : tools,
    allowedTools: tools,
    disallowedTools: skills ? disallowedTools.filter((t) => t !== SKILL_TOOL) : disallowedTools,
    ...(skills ? { skills: skills.option } : {}),
    mcpServers: {},
    strictMcpConfig: true,
    // 02 §7.3: engine sở hữu hook; không nạp settings/hook của repo hay của user. Slash command / CLAUDE.md: S4.
    settingSources: [],
    // Plugin snapshot đã làm sạch (F06 R2b): chỉ `commands/` và `skills/`, không đọc `.mcp.json`.
    ...(input.plugin ? { plugins: [{ type: 'local' as const, path: input.plugin.path, skipMcpDiscovery: true }] } : {}),
    managedSettings: { ...LOCKDOWN },
    ...(Object.keys(settings).length ? { settings } : {}),
    hooks: { PreToolUse: [preToolUseHook(input, ctx, skills)], ...(input.compactNote ? { PreCompact: [preCompactHook(input.compactNote)] } : {}) },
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
    // Chữ dở (02 §5, F06 R6b): `stream_event` chỉ khi engine nghe; không thì SDK không phát, dãy message như cũ.
    ...(input.onPartialText ? { includePartialMessages: true } : {}),
    env: withClaudeDirs(
      {
        ...pickAgentEnv(ctx.env, [...CLAUDE_AUTH_ENV, ...ctx.envAllow]),
        CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev',
        // 02 §5, ADR-003: CLI tự thử lại structured output tối đa 2 lần (mặc định 5); engine thử thêm 1 lần bằng resume.
        MAX_STRUCTURED_OUTPUT_RETRIES: String(MAX_STRUCTURED_OUTPUT_RETRIES),
      },
      ctx.dirs,
    ),
    stderr: ctx.stderr,
    ...(ctx.pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: ctx.pathToClaudeCodeExecutable } : {}),
  };
}
