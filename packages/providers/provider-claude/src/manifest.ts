// Manifest, model tĩnh dự phòng và ánh xạ tool profile của Claude (01 §3.3, 02 §7.1).
import type { Effort, ModelInfo, ProviderManifest, ProviderToolProfile } from '@aidev/contracts';

/** Biến xác thực của Claude Code (02 §5: được vào env của process agent). Chỉ đọc sự có mặt, không đọc giá trị. */
export const CLAUDE_AUTH_ENV: readonly string[] = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];

export const CLAUDE_MANIFEST: ProviderManifest = {
  id: 'claude',
  displayName: 'provider.claude',
  roles: ['implementer', 'reviewer', 'planner', 'assistant'],
  capabilities: { write: true, readScope: 'enforced', resume: true, slashCommands: true, maxTurns: true, isolationLevels: ['A'], prSource: true },
  auth: {
    methods: ['cli-login', 'env-key'],
    envKeys: [...CLAUDE_AUTH_ENV],
    loginHintKey: 'provider.claude.loginHint',
    loginCommand: 'claude',
  },
};

const READ_TOOLS = ['Read', 'Glob', 'Grep'] as const;
const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'] as const;
const SHELL_TOOLS = ['Bash', 'PowerShell'] as const;
/** Tắt ở v1 với mọi profile (02 §7.1: MCP, WebFetch, Agent con). */
const ALWAYS_OFF = ['WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill', 'SlashCommand'] as const;

export interface ClaudeToolSet {
  /** `tools` + `allowedTools` (với `permissionMode: 'dontAsk'` mọi thứ khác bị từ chối). */
  tools: string[];
  disallowedTools: string[];
}

/** Ánh xạ profile → tập tool Claude (02 §7.1, ADR-002). `none`: không tool nào trong ngữ cảnh. */
export function claudeToolSet(profile: ProviderToolProfile, platform: NodeJS.Platform = process.platform): ClaudeToolSet {
  const shell = SHELL_TOOLS.filter((t) => t !== 'PowerShell' || platform === 'win32');
  if (profile === 'workspace-write') {
    return { tools: [...READ_TOOLS, 'Write', 'Edit', ...shell], disallowedTools: [...ALWAYS_OFF] };
  }
  if (profile === 'none') return { tools: [], disallowedTools: [...READ_TOOLS, ...WRITE_TOOLS, ...SHELL_TOOLS, ...ALWAYS_OFF] };
  return { tools: [...READ_TOOLS], disallowedTools: [...WRITE_TOOLS, ...SHELL_TOOLS, ...ALWAYS_OFF] };
}

export function familyOf(id: string): string {
  const m = /claude-(opus|sonnet|haiku|fable)/i.exec(id) ?? /^(opus|sonnet|haiku|fable)/i.exec(id);
  return m?.[1] ? `claude-${m[1].toLowerCase()}` : 'claude';
}

const TIER: Readonly<Record<string, ModelInfo['costTier']>> = {
  'claude-opus': 'high',
  'claude-fable': 'high',
  'claude-sonnet': 'mid',
  'claude-haiku': 'low',
};

/** `contextTokens` để trống khi không biết (supportedModels() không trả) — 01 §3.3. */
export function claudeModel(id: string, alias: string | undefined, effort: readonly Effort[], contextTokens?: number): ModelInfo {
  const family = familyOf(alias ?? id);
  return {
    id,
    ...(alias ? { alias } : {}),
    family,
    // outputFormat json_schema của Claude Code dùng được với mọi model (S3 đo độ tin cậy).
    capabilities: { structuredOutput: true, effort: [...effort], ...(contextTokens ? { contextTokens } : {}) },
    costTier: TIER[family] ?? 'mid',
  };
}

/**
 * Danh sách tĩnh dự phòng khi `supportedModels()` không chạy được (01 §3.3). Id = alias: Claude Code nhận alias và
 * tự đổi sang model mới nhất của họ. Danh sách động (`listModels`) mới có id thật.
 */
export const CLAUDE_STATIC_MODELS: ModelInfo[] = [
  claudeModel('opus', 'opus', ['low', 'medium', 'high']),
  claudeModel('sonnet', 'sonnet', ['low', 'medium', 'high']),
  claudeModel('haiku', 'haiku', []),
];
