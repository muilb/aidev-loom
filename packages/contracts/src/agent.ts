// Contract agent provider — 01 §3.3 (provider + model, hai tầng năng lực) và 02 §5 (AgentProvider, AgentEvent).
// Schema zod là nguồn; type suy ra từ schema. `AgentProvider` / `AgentRunInput` là interface (có hàm, AbortSignal).
import { z } from 'zod';
import type { AuthStatus } from './common.ts';

/** 4 vai trò gốc cố định trong kernel (01 §3.3). Vai trò tuỳ chỉnh luôn quy về một vai trò gốc qua `base`. */
export const AGENT_ROLES = ['implementer', 'reviewer', 'planner', 'assistant'] as const;
export const AgentRoleSchema = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

/** Mức cô lập (README §9, 02 §7.1b). v1 chỉ có `A`. */
export const IsolationLevelSchema = z.enum(['A', 'B', 'C']);
export type IsolationLevel = z.infer<typeof IsolationLevelSchema>;

export const EffortSchema = z.enum(['low', 'medium', 'high']);
export type Effort = z.infer<typeof EffortSchema>;

/** Tool profile cố định trong kernel (02 §7.1). */
export const TOOL_PROFILES = ['read-only', 'workspace-write', 'chat'] as const;
export const ToolProfileSchema = z.enum(TOOL_PROFILES);
export type ToolProfile = z.infer<typeof ToolProfileSchema>;

export const AuthMethodSchema = z.enum(['cli-login', 'env-key']);

/** Mô tả provider — UI đọc để hiển thị, không biết code provider (01 §3.3). */
export const ProviderManifestSchema = z.object({
  /** Chuỗi tự do ('claude', 'codex', …) — không phải union cố định (02 §5). */
  id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  /** Khoá i18n. */
  displayName: z.string().min(1),
  roles: z.array(AgentRoleSchema),
  capabilities: z.object({
    write: z.boolean(),
    readScope: z.enum(['enforced', 'none']),
    resume: z.boolean(),
    slashCommands: z.boolean(),
    isolationLevels: z.array(IsolationLevelSchema).min(1),
  }),
  auth: z.object({
    methods: z.array(AuthMethodSchema),
    envKeys: z.array(z.string()),
    loginHint: z.string(),
  }),
});
export type ProviderManifest = z.infer<typeof ProviderManifestSchema>;

/** Năng lực tầng model (01 §3.3). `listModels()` trả về; có danh sách tĩnh dự phòng. */
export const ModelInfoSchema = z.object({
  /** Id thật của vendor. */
  id: z.string().min(1),
  /** Tên ngắn ('opus', 'sonnet') — cho phép ghi ngắn trong workflow; đổi sang `id` lúc resolve. */
  alias: z.string().min(1).optional(),
  /** Nhóm để so "khác model" (diversity). */
  family: z.string().min(1),
  capabilities: z.object({
    structuredOutput: z.boolean(),
    effort: z.array(EffortSchema),
    contextTokens: z.number().int().nonnegative(),
  }),
  costTier: z.enum(['low', 'mid', 'high']),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

/** Đơn vị gán cho một vai trò: cặp provider + model (01 §3.3). */
export const AgentRefSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  effort: EffortSchema.optional(),
});
export type AgentRef = z.infer<typeof AgentRefSchema>;

export const RoleAssignmentSchema = z.object({
  chain: z.array(AgentRefSchema).min(1),
  diversity: z.enum(['model', 'provider', 'none']).optional(),
  onUnavailable: z.enum(['fail', 'next']).optional(),
});
export type RoleAssignment = z.infer<typeof RoleAssignmentSchema>;

/**
 * Yêu cầu của từng vai trò gốc lên hai tầng (01 §3.3, 02 §7.2): profile mà vai trò chạy (02 §7.1),
 * năng lực tầng provider và tầng model. Registry và provider-testkit dùng chung bảng này.
 */
export const ROLE_REQUIREMENTS: Readonly<
  Record<AgentRole, { profile: ToolProfile; providerWrite: boolean; structuredOutput: boolean }>
> = {
  implementer: { profile: 'workspace-write', providerWrite: true, structuredOutput: false },
  reviewer: { profile: 'read-only', providerWrite: false, structuredOutput: true },
  planner: { profile: 'read-only', providerWrite: false, structuredOutput: false },
  assistant: { profile: 'chat', providerWrite: false, structuredOutput: false },
};

/** 02 §5. `transient` → kernel thử lại; `rate_limited` → kernel chờ rồi chạy lại lượt; còn lại → bước `failed`. */
export const AGENT_ERROR_CODES = [
  'auth',
  'quota',
  'rate_limited',
  'model_unavailable',
  'transient',
  'aborted',
  'timeout',
  'schema',
  'internal',
] as const;
export const AgentErrorCodeSchema = z.enum(AGENT_ERROR_CODES);
export type AgentErrorCode = z.infer<typeof AgentErrorCodeSchema>;

/** Mã lỗi mà kernel được tự chạy lại lượt (`retryable: true`). */
export const RETRYABLE_ERROR_CODES: readonly AgentErrorCode[] = ['transient', 'rate_limited'];

const tokens = z.number().int().nonnegative();

/**
 * Sự kiện của một lượt (02 §5). Quy ước usage (S9, chờ chốt ở 02 §5): `input` là TỔNG token đầu vào của lượt,
 * đã gồm `cacheRead` và `cacheWrite` (hai trường sau là phần của `input`).
 */
export const AgentEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('tool_call'), id: z.string().min(1), name: z.string().min(1), input: z.unknown() }),
  z.object({ type: z.literal('tool_result'), id: z.string().min(1), ok: z.boolean(), summary: z.string() }),
  z.object({
    type: z.literal('tool_blocked'),
    id: z.string().min(1),
    name: z.string().min(1),
    rule: z.string(),
    reason: z.string(),
  }),
  z.object({ type: z.literal('usage'), input: tokens, output: tokens, cacheRead: tokens, cacheWrite: tokens }),
  z.object({
    type: z.literal('done'),
    sdkSessionId: z.string().min(1),
    finalText: z.string(),
    structured: z.unknown().optional(),
  }),
  z.object({
    type: z.literal('error'),
    code: AgentErrorCodeSchema,
    message: z.string(),
    retryable: z.boolean(),
    /** Chỉ cho `rate_limited` — 02 §5 (văn xuôi) nói "event có thể kèm retryAfterMs" nhưng type 02 §5 chưa có. */
    retryAfterMs: tokens.optional(),
  }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;
export type AgentEventOf<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>;
export type UsageEvent = AgentEventOf<'usage'>;

/** JSON Schema cho structured output (`outputFormat` của Claude, `outputSchema` của Codex). */
export type JSONSchema = Record<string, unknown>;

/**
 * Tập con cấu trúc của `AbortSignal`: `contracts` dùng chung cho UI (DOM) và engine (Node) và không kéo type
 * của môi trường nào. `AbortSignal` thật gán được vào đây.
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

export interface AgentRunInput {
  cwd: string;
  prompt: string;
  systemAppend?: string;
  /** Luôn có — đã resolve và snapshot (02 §7.2); provider không tự chọn. */
  model: string;
  effort?: Effort;
  profile: ToolProfile;
  outputSchema?: JSONSchema;
  resumeSessionId?: string;
  limits: { maxTurns: number; timeoutMin: number };
  signal: AbortSignalLike;
}

/** Contract agent provider (02 §5). Mọi khác biệt giữa provider nằm trong `manifest` và package provider. */
export interface AgentProvider {
  readonly manifest: ProviderManifest;
  /** Không tốn token, có cache. */
  listModels(): Promise<ModelInfo[]>;
  /** Không tốn token. */
  authStatus(): Promise<AuthStatus>;
  /** Một lượt. Kết thúc bằng đúng một `done` hoặc `error`; phát `usage` ít nhất một lần. */
  run(input: AgentRunInput): AsyncIterable<AgentEvent>;
}

export function agentError(code: AgentErrorCode, message: string, retryAfterMs?: number): AgentEventOf<'error'> {
  return {
    type: 'error',
    code,
    message: redactSecrets(message),
    retryable: RETRYABLE_ERROR_CODES.includes(code),
    ...(retryAfterMs !== undefined && code === 'rate_limited' ? { retryAfterMs: Math.max(0, Math.round(retryAfterMs)) } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Che secret (02 §5: "Message lỗi và mọi text ghi ra transcript PHẢI qua bộ che secret") — mang từ PoC errors.ts.

const SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{12,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
];
const BEARER_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const ASSIGNMENT_PATTERN =
  /\b((?:[A-Z0-9_]*API[_-]?KEY|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password|passwd)["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi;

export const REDACTED = '[REDACTED]';

/** Thay mọi thứ trông như khoá / token bằng `[REDACTED]`. Hàm thuần, idempotent. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_TOKEN_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(BEARER_PATTERN, (_m, kind: string) => `${kind} ${REDACTED}`);
  return out.replace(ASSIGNMENT_PATTERN, (m, key: string) => (m.endsWith(REDACTED) ? m : `${key}${REDACTED}`));
}

// ---------------------------------------------------------------------------------------------------------------
// Phân loại lỗi từ văn bản (PoC: tiền tố quota:/auth:/model:) → AgentErrorCode. Provider dùng khi SDK không có mã.

const HTTP = String.raw`\b(?:status|http|error|code)[ :=]{1,3}`;
const RULES: readonly { code: AgentErrorCode; re: RegExp }[] = [
  {
    code: 'quota',
    re: /\bquota\b|\busage limit|\bhit your (?:usage )?limit|\binsufficient_quota\b|\bcredit balance\b|\bout of credits\b|\bbilling[ _]error\b/i,
  },
  { code: 'rate_limited', re: new RegExp(String.raw`\brate[ _-]?limit|\btoo many requests\b|${HTTP}429\b|\b429 too many\b`, 'i') },
  {
    code: 'auth',
    re: new RegExp(
      String.raw`\bnot logged in\b|\blog ?in required\b|\bplease (?:run )?\/?login\b|\bunauthori[sz]ed\b|\bauthentication(?:_failed| failed| error)\b|\binvalid (?:x-)?api[ -]?key\b|${HTTP}401\b|\bnot authenticated\b|\btoken (?:has )?expired\b`,
      'i',
    ),
  },
  {
    code: 'model_unavailable',
    re: /\bdoes not have access to (?:the )?model\b|\bmodel_not_found\b|\bmodel\b[^.\n]{0,80}\b(?:does not exist|not found|is not supported)\b|\bnot supported\b[^.\n]{0,60}\bmodel\b|\binvalid model\b/i,
  },
  {
    code: 'transient',
    re: new RegExp(
      String.raw`\boverloaded\b|\bserver[ _]error\b|${HTTP}5\d\d\b|\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND)\b|\bstream disconnected\b|\bconnection (?:reset|closed|error)\b|\breconnecting\b`,
      'i',
    ),
  },
];

/** Phân loại một message lỗi tự do. Không khớp gì → `internal` (bước fail, không thử lại). */
export function classifyErrorText(message: string): AgentErrorCode {
  for (const r of RULES) if (r.re.test(message)) return r.code;
  return 'internal';
}

// ---------------------------------------------------------------------------------------------------------------
// Env allowlist của process agent (02 §5).

/** Biến luôn được giữ (02 §5). So khớp không phân biệt hoa thường (Windows: `Path`). */
export const AGENT_ENV_BASE: readonly string[] = ['PATH', 'HOME', 'USERPROFILE', 'LANG', 'TEMP', 'TMP'];

/** Chỉ giữ biến trong allowlist: base + biến xác thực của chính provider + biến project khai báo. */
export function pickAgentEnv(
  source: Readonly<Record<string, string | undefined>>,
  allow: readonly string[],
): Record<string, string> {
  const keep = new Set([...AGENT_ENV_BASE, ...allow].map((k) => k.toUpperCase()));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) if (v !== undefined && keep.has(k.toUpperCase())) out[k] = v;
  return out;
}
