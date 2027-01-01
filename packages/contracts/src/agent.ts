// Contract agent provider: 01 §3.3 (hai tầng năng lực), 02 §5. Schema zod là nguồn; `AgentProvider`, `AgentRunInput` là interface (có hàm).
import { z } from 'zod';
import type { AgentImage } from './attachment.ts';
import type { AbortSignalLike, AuthStatus } from './common.ts';
import { EffortSchema, type Effort, type ModelInfo, type ProviderModelSource } from './model-info.ts';
import { redactSecrets } from './redact.ts';

export * from './model-info.ts';

/** 4 vai trò gốc cố định trong kernel (01 §3.3). Vai trò tuỳ chỉnh luôn quy về một vai trò gốc qua `base`. */
export const AGENT_ROLES = ['implementer', 'reviewer', 'planner', 'assistant'] as const;
export const AgentRoleSchema = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

/** Mức cô lập (README §9, 02 §7.1b). v1 chỉ có `A`. */
export const IsolationLevelSchema = z.enum(['A', 'B', 'C']);
export type IsolationLevel = z.infer<typeof IsolationLevelSchema>;

/**
 * Tool profile cố định trong kernel (02 §7.1). `chat` chỉ có ở tầng workflow/vai trò: engine đổi thành `read-only`
 * (có project) hoặc `none` (không có project) trước khi gọi provider — provider không bao giờ nhận `chat`.
 */
export const TOOL_PROFILES = ['read-only', 'workspace-write', 'chat', 'none'] as const;
export const ToolProfileSchema = z.enum(TOOL_PROFILES);
export type ToolProfile = z.infer<typeof ToolProfileSchema>;

/** Profile mà provider nhận trong `AgentRunInput` (02 §5). */
export const PROVIDER_TOOL_PROFILES = ['read-only', 'workspace-write', 'none'] as const;
export const ProviderToolProfileSchema = z.enum(PROVIDER_TOOL_PROFILES);
export type ProviderToolProfile = z.infer<typeof ProviderToolProfileSchema>;

/** Đổi profile tầng vai trò sang profile gửi provider (02 §7.1, F06 R9b). */
export function providerProfile(profile: ToolProfile, hasProject: boolean): ProviderToolProfile {
  if (profile === 'chat') return hasProject ? 'read-only' : 'none';
  return profile;
}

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
    /** Áp được `limits.maxTurns` (codex false: SDK không có option tương đương) — 01 §3.3. */
    maxTurns: z.boolean(),
    isolationLevels: z.array(IsolationLevelSchema).min(1),
    /** Chạy được trong session bắt đầu từ một PR (F10 R20). Vắng = chưa: provider mới phải tự khai thì mới được chọn. */
    prSource: z.boolean().optional(),
  }),
  auth: z.object({
    methods: z.array(AuthMethodSchema),
    envKeys: z.array(z.string()),
    /** Khoá i18n trong namespace của provider (NFR-10): câu hướng dẫn đăng nhập, không chứa câu chữ cứng. */
    loginHintKey: z.string().min(1).max(200),
    /** Lệnh CLI nguyên văn (không dịch); UI chỉ hiện / sao chép, KHÔNG BAO GIỜ chạy. Vắng khi chỉ dùng env-key. */
    loginCommand: z.string().min(1).max(200).optional(),
  }),
});
export type ProviderManifest = z.infer<typeof ProviderManifestSchema>;

/** Đơn vị gán cho một vai trò: cặp provider + model (01 §3.3). Strict: dùng trong cấu hình (settings, workflow — 02 §3.9b). */
export const AgentRefSchema = z.strictObject({
  provider: z.string().min(1),
  model: z.string().min(1),
  effort: EffortSchema.optional(),
});
export type AgentRef = z.infer<typeof AgentRefSchema>;

export const RoleAssignmentSchema = z.strictObject({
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

/**
 * 02 §5. `transient` → kernel thử lại; `rate_limited` → kernel chờ rồi chạy lại lượt; `session_not_found` → kernel mở
 * phiên mới (F04 R3, F06 R15); còn lại → bước `failed`.
 */
export const AGENT_ERROR_CODES = [
  'auth',
  'quota',
  'rate_limited',
  'model_unavailable',
  'transient',
  'aborted',
  'timeout',
  /** Vượt `limits.maxTurns`; không thử lại → step `failed: max_turns`. */
  'max_turns',
  'schema',
  /**
   * `resumeSessionId` không còn ở phía provider (`retryable: false`). CHỈ khi SDK / CLI báo rõ phiên không tồn tại;
   * lỗi không rõ vẫn là `internal` — map nhầm làm kernel lặng lẽ mở phiên mới, mất ngữ cảnh (AC-06-36).
   */
  'session_not_found',
  'internal',
] as const;
export const AgentErrorCodeSchema = z.enum(AGENT_ERROR_CODES);
export type AgentErrorCode = z.infer<typeof AgentErrorCodeSchema>;

/** Mã lỗi mà kernel được tự chạy lại lượt (`retryable: true`). */
export const RETRYABLE_ERROR_CODES: readonly AgentErrorCode[] = ['transient', 'rate_limited'];

const tokens = z.number().int().nonnegative();

/** Phạm vi của một event `usage` (02 §5). */
export const USAGE_SCOPES = ['call', 'session_total'] as const;

/**
 * Trần của event `plugins_loaded` (F06 R2b). Provider cắt danh sách dài hơn và đặt `truncated: true`; tên / đường dẫn dài
 * hơn trần → cắt.
 */
export const PLUGINS_LOADED_LIMITS = { plugins: 50, skills: 500, name: 200, path: 4096 } as const;

/**
 * Sự kiện của một lượt (02 §5). Usage: `input` GỒM cả `cacheRead` và `cacheWrite`.
 * - `scope: 'call'`: một lần gọi model trong lượt (kernel ép budget giữa lượt, INV-09).
 * - `scope: 'session_total'`: cuối lượt, đúng một event = tổng CỘNG DỒN của phiên SDK; kernel trừ mốc (`turnUsage`).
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
    /** Tên guard script đã deny (02 §7.3 bước 4, `rule: 'guard'`); vắng với các tầng khác. */
    guard: z.string().min(1).max(64).optional(),
  }),
  z.object({
    type: z.literal('usage'),
    scope: z.enum(USAGE_SCOPES),
    input: tokens,
    output: tokens,
    cacheRead: tokens,
    cacheWrite: tokens,
    /** Chi phí vendor báo (USD); ở `session_total` là số cộng dồn của phiên. Chỉ để hiển thị (02 §5). */
    costUsd: z.number().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('compacted'),
    trigger: z.enum(['auto', 'manual']),
    preTokens: tokens,
    postTokens: tokens.optional(),
    durationMs: tokens.optional(),
  }),
  /**
   * Plugin và skill mà provider báo đã nạp khi mở lượt (F06 R2b; Claude: message `system/init`), kể cả plugin / skill ở tầng
   * managed của máy. Chỉ để ghi transcript (kiểm lại sau), kernel không quyết định gì theo event này. Không phát khi provider
   * không báo hoặc cả hai danh sách rỗng.
   */
  z.object({
    type: z.literal('plugins_loaded'),
    plugins: z
      .array(
        z.object({
          name: z.string().min(1).max(PLUGINS_LOADED_LIMITS.name),
          /** Thư mục plugin provider báo (plugin snapshot của session hoặc plugin managed); vắng nếu provider không báo. */
          path: z.string().min(1).max(PLUGINS_LOADED_LIMITS.path).optional(),
        }),
      )
      .max(PLUGINS_LOADED_LIMITS.plugins),
    /** Tên skill như provider báo (Claude: `<plugin>:<skill>` với skill của plugin). */
    skills: z.array(z.string().min(1).max(PLUGINS_LOADED_LIMITS.name)).max(PLUGINS_LOADED_LIMITS.skills),
    /** Có danh sách vượt `PLUGINS_LOADED_LIMITS` và đã bị cắt. */
    truncated: z.literal(true).optional(),
  }),
  /**
   * Mã phiên phía hãng, phát ngay ở tin đầu của lượt (Claude: `system/init`; Codex: `thread.started`), một lần cho mỗi mã, để lượt hỏng cũng dọn
   * được file phiên (F06 R17). Chỉ ghi transcript, không hiện thành dòng. Bước chỉ tiếp tục phiên của lượt đã xong (`done`).
   */
  z.object({ type: z.literal('provider_session'), sdkSessionId: z.string().min(1) }),
  z.object({
    type: z.literal('done'),
    sdkSessionId: z.string().min(1),
    finalText: z.string(),
    structured: z.unknown().optional(),
    /**
     * Token đang chiếm context của phiên SDK cuối lượt (Claude: `getContextUsage().totalTokens`, không dùng `percentage`,
     * S1). Vắng = provider không báo (Codex, Q6-F06-6). Dùng cho `continue_session` (F06 R15).
     */
    contextTokens: z.number().int().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('error'),
    code: AgentErrorCodeSchema,
    message: z.string(),
    retryable: z.boolean(),
    /** Chỉ cho `rate_limited` (02 §5). */
    retryAfterMs: tokens.optional(),
    /** Chỉ cho `quota`: lúc dùng lại được (epoch ms) theo hãng báo; vắng = hãng không báo (F04 R9b). */
    availableAt: tokens.optional(),
    /** Chỉ cho `internal`: tiến trình AI thoát khi lượt đã bắt đầu (đã có `provider_session`) mà chưa có kết quả. Không khởi động được thì vắng (F07 R3b). */
    died: z.literal(true).optional(),
  }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;
export type AgentEventOf<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>;
export type UsageEvent = AgentEventOf<'usage'>;

/** JSON Schema cho structured output (`outputFormat` của Claude, `outputSchema` của Codex). */
export type JSONSchema = Record<string, unknown>;

/** Kết quả của chuỗi kiểm tra 02 §7.3 cho một lần gọi tool. Không có `allow`: hook không bao giờ mở thêm quyền. */
export type ToolGuardDecision = { decision: 'pass' } | { decision: 'deny'; rule: string; reason: string; guard?: string };
/** Chuỗi kiểm tra của engine (02 §5, §7.3); provider `readScope: 'none'` bỏ qua. */
export type ToolGuard = (call: { tool: string; input: unknown }) => Promise<ToolGuardDecision>;

export interface AgentRunInput {
  cwd: string;
  prompt: string;
  systemAppend?: string;
  /** Luôn có — đã resolve và snapshot (02 §7.2); provider không tự chọn. */
  model: string;
  effort?: Effort;
  /** Engine đã đổi `chat` thành `read-only` hoặc `none` (`providerProfile`). */
  profile: ProviderToolProfile;
  outputSchema?: JSONSchema;
  attachments?: readonly AgentImage[];
  resumeSessionId?: string;
  /** false → không giữ lịch sử phiên trên đĩa nếu provider làm được (F06 R17). */
  persistSession?: boolean;
  toolGuard?: ToolGuard;
  /**
   * Hạn chờ một lần `toolGuard` (giây) = tổng timeout guard script + biên (02 §7.1, §7.3); provider dùng làm timeout của hook,
   * quá hạn → chặn tool. Vắng = mặc định của provider (không có guard script).
   */
  toolGuardTimeoutSec?: number;
  /** `maxTurns` chỉ áp khi `manifest.capabilities.maxTurns` (01 §3.3). */
  limits: { maxTurns: number; timeoutMin: number };
  signal: AbortSignalLike;
  /** Plugin snapshot của session (F06 R2b, ADR-004): thư mục đã làm sạch; vắng = không nạp slash command / skill. */
  plugin?: { path: string };
  /** Skill được dùng (F06 R2b): vắng = `'off'` (không có tool `Skill`). */
  skills?: AgentSkills;
  /**
   * Rule deny đọc / sửa của provider, sinh từ cùng nguồn danh sách nhạy cảm của guard (02 §7.3 lớp 1, ADR-002), dạng
   * `Read(<glob>)`, `Edit(<glob>)`. Vắng = chưa nối (lõi Phase 1); khi T-06-28 nối, lõi luôn truyền.
   */
  denyRules?: readonly string[];
  /**
   * Chữ dở của câu trả lời (02 §5 "Chữ dở"): provider hiện dần được (Claude) gọi hàm này theo đúng thứ tự stream, chỉ với
   * khối chữ của câu trả lời (không phần suy nghĩ, không agent con). Chữ THÔ, chưa che: engine che phần ổn định trước khi
   * đẩy lên UI. Chỉ để hiển thị — không phải `AgentEvent`, không vào transcript. Vắng / provider không hỗ trợ → bỏ qua.
   */
  onPartialText?: (p: AgentPartialText) => void;
  /**
   * Nội dung cần giữ khi SDK tự nén giữa lượt (F06 R16): provider có chỗ gắn chỉ dẫn nén (Claude) gọi hàm này lúc nén và dùng lại một kết
   * quả cho mọi lần hook chạy trong cùng lần nén. Đã che khoá và cắt theo trần. Vắng / provider không hỗ trợ → bỏ qua.
   */
  compactNote?: () => Promise<string>;
}

/**
 * Tín hiệu chữ dở (02 §5): `delta` nối thêm vào khối đang mở (mở khối mới nếu chưa có); `discard` bỏ khối đang mở (SDK
 * viết lại từ đầu, ví dụ thử lại lời gọi model). Khối đang mở đóng khi provider phát `text` (bản đầy đủ của khối) hoặc event
 * kết thúc lượt (`done` / `error`); event khác tới giữa lúc viết không ngắt khối, `delta` sau đó nối tiếp vào khối đó.
 * Provider không gửi chữ của khối sau trước khi đã phát `text` của khối trước.
 */
export type AgentPartialText = { type: 'delta'; text: string } | { type: 'discard' };

/** Giá trị `skills` của bước (F06 R2b): tắt, tất cả, hoặc danh sách tên skill trong plugin snapshot. */
export type AgentSkills = 'off' | 'all' | readonly string[];

/**
 * Cổng file phiên SDK trên đĩa (F06 R17, F13 R9): đọc dung lượng để xem trước dọn dẹp và xoá theo danh sách phiên.
 * Chỉ đụng file của đúng các `sdkSessionId` truyền vào (id không phải đường dẫn: provider tự ghép vào thư mục phiên của
 * nó, id chứa ký tự đường dẫn → bỏ qua); id không còn file → 0 byte / không lỗi. Provider cài ở T-06-43.
 */
export interface ProviderSessionFiles {
  sessionFilesSize(sdkSessionIds: readonly string[]): Promise<{ bytes: number }>;
  deleteSessionFiles(sdkSessionIds: readonly string[]): Promise<{ deleted: number }>;
}

/** Bốn trường token của usage (không gồm `costUsd`). */
export type Usage4 = Pick<UsageEvent, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>;
export const ZERO_USAGE: Readonly<Usage4> = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** "cache N %" của thẻ lượt và event cuối lượt (F06 R14): `cacheRead / input` (`input` đã gồm cache, 02 §5); lượt không có input → null. */
export function cachePercent(u: Pick<Usage4, 'input' | 'cacheRead'>): number | null {
  return u.input > 0 ? Math.round((u.cacheRead / u.input) * 100) : null;
}

/** Mốc của phiên mà kernel lưu sau mỗi lượt: token + chi phí cộng dồn (nếu provider báo). */
export type UsageBaseline = Usage4 & { costUsd?: number };

function addUsage(a: Usage4, b: Usage4): Usage4 {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite };
}

/**
 * `session_total` nhỏ hơn mốc của lượt trước: giả định "usage cộng dồn theo phiên SDK" sai với provider này (hoặc mốc
 * lấy nhầm phiên). Kernel xử lý như lỗi `internal` của lượt — KHÔNG làm tròn về 0 (sẽ âm thầm tính thiếu budget).
 */
export class UsageAccountingError extends Error {
  readonly code = 'internal' as const;
  readonly sessionTotal: UsageBaseline;
  readonly baseline: UsageBaseline;
  constructor(sessionTotal: UsageBaseline, baseline: UsageBaseline) {
    super(`usage: session_total nhỏ hơn mốc lượt trước (${JSON.stringify(sessionTotal)} < ${JSON.stringify(baseline)})`);
    this.name = 'UsageAccountingError';
    this.sessionTotal = sessionTotal;
    this.baseline = baseline;
  }
}

/** Sai số dấu phẩy động cho phép khi trừ chi phí (USD). */
const COST_EPSILON = 1e-9;

function subUsage(a: UsageBaseline, b: UsageBaseline): { tokens: Usage4; costUsd?: number } {
  const d = { input: a.input - b.input, output: a.output - b.output, cacheRead: a.cacheRead - b.cacheRead, cacheWrite: a.cacheWrite - b.cacheWrite };
  if (d.input < 0 || d.output < 0 || d.cacheRead < 0 || d.cacheWrite < 0) throw new UsageAccountingError(a, b);
  if (a.costUsd === undefined) return { tokens: d };
  const cost = a.costUsd - (b.costUsd ?? 0);
  if (cost < -COST_EPSILON) throw new UsageAccountingError(a, b);
  return { tokens: d, costUsd: Math.max(0, cost) };
}

export interface TurnUsage {
  /** Token của lượt (budget tính theo đây, 02 §14.2). */
  total: Usage4;
  /** Chi phí của lượt do vendor báo (`session_total.costUsd` − mốc); không có → để trống, UI hiện "—" (F06 R4). */
  costUsd?: number;
  /** Tổng tạm các `call` trong lượt. */
  calls: Usage4;
  /** Mốc mới để kernel lưu theo `sdkSessionId`. */
  nextBaseline: UsageBaseline;
}

/**
 * Tổng usage của một lượt theo quy tắc 02 §5 (hàm thuần, kernel và testkit dùng chung):
 * - có `session_total` → tổng lượt = `session_total` − `baseline` (mốc = `session_total` của lượt trước cùng
 *   `sdkSessionId`; phiên mới = 0), cả token lẫn `costUsd`; `nextBaseline` = `session_total` để kernel lưu;
 * - không có (lượt lỗi) → tổng các `call`, không có chi phí, mốc giữ nguyên.
 * Ném `UsageAccountingError` nếu `session_total` nhỏ hơn mốc ở bất kỳ trường nào (kể cả chi phí).
 */
export function turnUsage(events: readonly AgentEvent[], baseline: UsageBaseline = ZERO_USAGE): TurnUsage {
  let calls: Usage4 = { ...ZERO_USAGE };
  let session: UsageBaseline | undefined;
  for (const e of events) {
    if (e.type !== 'usage') continue;
    const u: Usage4 = { input: e.input, output: e.output, cacheRead: e.cacheRead, cacheWrite: e.cacheWrite };
    if (e.scope === 'call') calls = addUsage(calls, u);
    else session = e.costUsd !== undefined ? { ...u, costUsd: e.costUsd } : u;
  }
  if (!session) return { total: calls, calls, nextBaseline: { ...baseline } };
  const d = subUsage(session, baseline);
  return { total: d.tokens, ...(d.costUsd !== undefined ? { costUsd: d.costUsd } : {}), calls, nextBaseline: session };
}

/** Ngân sách token của một lượt (02 §14.2): cache đọc chỉ tính 10 %. */
export function budgetTokens(u: Usage4): number {
  return Math.round(u.input - 0.9 * u.cacheRead + u.output);
}

/**
 * Contract agent provider (02 §5). Mọi khác biệt giữa provider nằm trong `manifest` và package provider.
 * Provider giữ file phiên trên đĩa cài thêm `ProviderSessionFiles` (vắng = không có file phiên để dọn); provider đọc danh sách
 * model lâu cài thêm `ProviderModelSource`.
 */
export interface AgentProvider extends Partial<ProviderSessionFiles>, Partial<ProviderModelSource> {
  readonly manifest: ProviderManifest;
  /** Không tốn token, có cache. */
  listModels(): Promise<ModelInfo[]>;
  /** Không tốn token. */
  authStatus(): Promise<AuthStatus>;
  /** Một lượt. Kết thúc bằng đúng một `done` hoặc `error`; phát `usage` ít nhất một lần. */
  run(input: AgentRunInput): AsyncIterable<AgentEvent>;
}

/** `availableAt` chỉ giữ ở `quota`, `retryAfterMs` chỉ giữ ở `rate_limited`. */
export function agentError(code: AgentErrorCode, message: string, retryAfterMs?: number, availableAt?: number): AgentEventOf<'error'> {
  return {
    type: 'error',
    code,
    message: redactSecrets(message),
    retryable: RETRYABLE_ERROR_CODES.includes(code),
    ...(retryAfterMs !== undefined && code === 'rate_limited' ? { retryAfterMs: Math.max(0, Math.round(retryAfterMs)) } : {}),
    ...(availableAt !== undefined && code === 'quota' ? { availableAt: Math.max(0, Math.round(availableAt)) } : {}),
  };
}
