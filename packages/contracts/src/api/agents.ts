// Provider, resolve agent, cô lập (F12 §6, 01 §3.3, 02 §7.2). Trạng thái đăng nhập KHÔNG bao giờ chứa giá trị khoá (AC-12-06).
import { z } from 'zod';
import { AgentErrorCodeSchema, AgentRoleSchema, IsolationLevelSchema, ModelInfoSchema, ProviderManifestSchema } from '../agent.ts';
import { IdSchema, TimestampSchema } from '../common.ts';
import { REVIEWER_KEY } from '../finding.ts';
import type { TreeKillMethod } from '../process.ts';
import { AgentChoiceSchema, EmptyInputSchema, ModelIdSchema, ProviderIdSchema, endpoint } from './endpoint.ts';
import { ResolveSkipReasonSchema } from './envelope.ts';

const count = z.number().int().nonnegative();

/** Schema của `AuthStatus` (common.ts) — không tốn token khi kiểm. */
export const AuthStatusSchema = z.strictObject({
  state: z.enum(['ok', 'missing', 'invalid', 'unknown']),
  method: z.enum(['cli-login', 'env-key']).optional(),
  detail: z.string().max(2000).optional(),
});

/** Một provider trong Settings › Agent và thanh trạng thái (F12 R5, R8; F16 R7). */
export const ProviderStatusSchema = z.strictObject({
  manifest: ProviderManifestSchema,
  sdkVersion: z.string().max(64).nullable(),
  auth: AuthStatusSchema,
  /** Từ `listModels()` (có cache); lỗi → `modelsError`, kèm mảng rỗng hoặc bản trước khi dấu tài khoản đổi. */
  models: z.array(ModelInfoSchema).max(500),
  modelsError: z.string().max(2000).nullable(),
  /** Lúc đọc được `models` từ provider; null = đang dùng danh sách dự phòng. Vắng = engine không biết. */
  modelsReadAt: TimestampSchema.nullable().optional(),
  /** Đang đọc, giao diện hỏi lại sau. `models` rỗng = lần đầu; có mục = bản trước khi dấu tài khoản đổi. */
  modelsPending: z.literal(true).optional(),
  turns: z.strictObject({ running: count, waiting: count, maxConcurrent: z.number().int().min(1).max(8) }),
  rateLimitedUntil: TimestampSchema.nullable(),
  rateLimited24h: count,
});
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;

/**
 * Kết quả resolve của một vai trò (02 §7.2) — UI hiển thị nguyên văn, không tính lại (AC-02-06, AC-12-08). Dùng chung cho
 * `agents.resolve` (Settings › Agent, F12 R7) và `workflow.preview.agents` (Xem trước, F02 R6).
 */
export const AgentResolutionSchema = z
  .strictObject({
    /** Vai trò gốc hoặc vai trò tuỳ chỉnh. */
    role: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
    base: AgentRoleSchema,
    /** Reviewer của bước `review`, khoá `<bước>#<thứ tự>` (`reviewerKey`); chỉ có ở Xem trước. Vắng = kết quả chung của vai trò. */
    reviewer: z.string().regex(REVIEWER_KEY).optional(),
    /** null = không mục nào dùng được. */
    selected: AgentChoiceSchema.nullable(),
    /** Các mục đứng trước mục được chọn (hoặc cả chuỗi khi không chọn được) và lý do bỏ qua. */
    skipped: z.array(z.strictObject({ ref: AgentChoiceSchema, reason: ResolveSkipReasonSchema, detail: z.string().max(500).optional() })).max(20),
    /** Phần còn lại của chuỗi sau mục được chọn (dự phòng lúc chạy). */
    remaining: z.array(AgentChoiceSchema).max(20),
    /**
     * `selected` chỉ được chọn nhờ `allowUnscopedProviders` của project (F12 R16): provider khai `capabilities.readScope`
     * khác `'enforced'` (v1: Codex) trong khi phạm vi đọc hiệu lực là `worktree` (02 §7.3) → UI hiện nhãn cảnh báo
     * "provider này không bị giới hạn đọc" (AC-06-18). Vắng = không cần nhãn (provider ép được phạm vi đọc, hoặc phạm vi là
     * `unrestricted`). Chỉ có khi `selected` khác null.
     */
    unscoped: z.literal(true).optional(),
    /** Chỉ ở Xem trước, khi `selected` null: mọi bước dùng vai trò này đều bỏ qua được nên không chặn tạo session (02 §7.2). */
    optional: z.literal(true).optional(),
  })
  .refine((r) => r.optional === undefined || r.selected === null, { message: 'optional_needs_none', path: ['optional'] })
  .refine((r) => r.unscoped === undefined || r.selected !== null, { message: 'unscoped_needs_selected', path: ['unscoped'] });
export type AgentResolution = z.infer<typeof AgentResolutionSchema>;

export const AgentsResolveOutputSchema = z.strictObject({ roles: z.array(AgentResolutionSchema).max(100) });

/** `agent.testModel` (F12 R6, AC-12-33): gọi thử thật, tốn token — UI hỏi xác nhận trước khi gửi. */
export const AgentTestModelInputSchema = z.strictObject({ provider: ProviderIdSchema, model: ModelIdSchema });
export const AgentTestModelOutputSchema = z.strictObject({
  ok: z.boolean(),
  /** Id model thật sau khi đổi alias. */
  model: ModelIdSchema.nullable(),
  latencyMs: count,
  error: z.strictObject({ code: AgentErrorCodeSchema, message: z.string().max(2000) }).nullable(),
  usage: z.strictObject({ input: count, output: count }).nullable(),
});

/** Mức cô lập đang dùng (F12 R10; v1: A). */
/**
 * Danh sách nhạy cảm built-in (02 §7.3 bước 2) theo nhãn hiển thị, đúng thứ tự `kernel/guard/sensitive.ts` so khớp. Chỉ xem,
 * không tắt được (F12 R15).
 */
export const BUILTIN_SENSITIVE_PATTERNS = [
  '~/.ssh/**',
  '~/.aws/**',
  '~/.azure/**',
  '~/.config/gh/**',
  '%APPDATA%/GitHub CLI/**',
  '<AIDEV_HOME>/**',
  '~/.git-credentials',
  '~/.claude/.credentials.json',
  '~/.codex/auth.json',
  '~/.npmrc',
  '**/.env*',
  '**/*.pem|*.key|*.pfx|*.p12',
] as const;

/**
 * `isolation.status` (F12 R10, R11, R15): mức cô lập, và danh sách chỉ đọc cho Settings › Bảo mật: danh sách nhạy cảm
 * built-in (`sensitive`) và đường dẫn bảo vệ mặc định (`protectedPaths` = `DEFAULT_POLICY.protected_paths`, 02 §8.2;
 * project thêm qua `policy.yaml`, không bớt được).
 */
export const IsolationStatusSchema = z.strictObject({
  level: IsolationLevelSchema,
  supported: z.array(IsolationLevelSchema).min(1).max(3),
  sensitive: z.array(z.string().min(1).max(200)).max(100),
  protectedPaths: z.array(z.string().min(1).max(200)).max(200),
  /**
   * Cách engine đang dừng cây tiến trình (ADR-006, T-08-20). `taskkill` = cách dự phòng, có thể sót tiến trình con → giao diện
   * cảnh báo (F12 R10, F16 R7). Vắng = engine không biết (engine cũ, không phải Windows) → không cảnh báo.
   */
  treeKill: z.enum(['job-object', 'taskkill'] satisfies TreeKillMethod[]).optional(),
});

export const agentCommands = {
  'agent.testModel': endpoint(AgentTestModelInputSchema, AgentTestModelOutputSchema),
} as const;

export const agentQueries = {
  'providers.status': endpoint(EmptyInputSchema, z.strictObject({ items: z.array(ProviderStatusSchema).max(50) })),
  'agents.resolve': endpoint(z.strictObject({ projectId: IdSchema.optional() }), AgentsResolveOutputSchema),
  'isolation.status': endpoint(EmptyInputSchema, IsolationStatusSchema),
} as const;
