// Contract F08 phía engine: `.aidev/checks.yaml` (`aidev/checks@1`, 02 §6.1, Q-F08-1), `.aidev/policy.yaml`
// (`aidev/policy@1`, 02 §8.1) + mặc định built-in + hợp chỉ thêm (02 §8.2, §3.9), `with` / output của step `check` và
// `policy` (F08 §6), port `CheckRunner` (cài ở `adapters/process`). Chỉ type + schema + hàm thuần.
import { z } from 'zod';
import { CommitShaSchema } from './api/trust.ts';
import type { AbortSignalLike } from './common.ts';
import { utf8Bytes } from './memory.ts';

// ───────────────────────── `.aidev/checks.yaml` (02 §6.1) ─────────────────────────

export const CHECKS_SCHEMA = 'aidev/checks@1' as const;
/** Giới hạn: số check trong file và trong `with.checks`, timeout (giây), `retry_on_flaky`. */
export const CHECK_LIMITS = { maxChecks: 50, maxPerStep: 20, maxTimeoutSec: 4 * 3600, maxRetryOnFlaky: 5, maxCommand: 8000 } as const;

/** Tên check, như `unit`, `e2e`, `lint-ts`. */
export const CheckNameSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
/** Nhóm `exclusive`: `true` = nhóm `default` (02 §6.1). */
export const EXCLUSIVE_DEFAULT_GROUP = 'default';
const command = z.string().trim().min(1).max(CHECK_LIMITS.maxCommand);
/** Đường dẫn tương đối trong worktree, không thoát ra ngoài (`..`), không tuyệt đối. */
const relDir = z
  .string()
  .min(1)
  .max(260)
  .refine((p) => !/^([a-zA-Z]:|[\\/])/.test(p) && !p.split(/[\\/]/).includes('..'), { message: 'relative_path' });

export const CheckDefSchema = z.strictObject({
  run: command,
  setup: command.optional(),
  /** Giây; hết giờ = fail (02 §6.2). */
  timeout: z.number().int().min(1).max(CHECK_LIMITS.maxTimeoutSec),
  exclusive: z.union([z.literal(true), CheckNameSchema]).optional(),
  /** Check này fail thì các check sau vẫn chạy (F08 R2). */
  continue_on_fail: z.boolean().default(false),
  /** Exit khác 0 / 2 → chạy lại tối đa n lần; pass ở lần sau → pass kèm nhãn "flaky" (Q-F08-1). */
  retry_on_flaky: z.number().int().min(0).max(CHECK_LIMITS.maxRetryOnFlaky).default(0),
});
export type CheckDefFile = z.infer<typeof CheckDefSchema>;

/** Tên biến env của `shared_cache` (F08 R1b). */
const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/);
/** Tên thư mục cache dùng chung: `<AIDEV_HOME>/cache/<projectId>/<tên>`. */
const cacheName = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,39}$/);

export const ChecksFileSchema = z.strictObject({
  schema: z.literal(CHECKS_SCHEMA),
  checks: z.record(CheckNameSchema, CheckDefSchema).refine((c) => Object.keys(c).length >= 1 && Object.keys(c).length <= CHECK_LIMITS.maxChecks, {
    message: 'checks_count',
  }),
  shared_cache: z.record(envName, cacheName).default({}),
  /** Thư mục giữ lại khi làm sạch cây (02 §6.4); cấp file. */
  cache_dirs: z.array(relDir).max(50).default([]),
});
export type ChecksFile = z.infer<typeof ChecksFileSchema>;

/** Lockfile đã biết ở gốc worktree; SHA-256 của chúng quyết định bỏ qua `setup` và cache kết quả (Q-F08-1, F08 R5). */
export const KNOWN_LOCKFILES = [
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'npm-shrinkwrap.json',
  'poetry.lock',
  'Pipfile.lock',
  'Cargo.lock',
  'go.sum',
] as const;

/** Định nghĩa một check đã chuẩn hoá cho `CheckRunner` (plan F08 §2). */
export interface CheckDef {
  name: string;
  run: string;
  setup?: string;
  timeoutSec: number;
  /** Nhóm đã chuẩn hoá (`true` → `default`). */
  exclusive?: string;
  continueOnFail: boolean;
  retryOnFlaky: number;
}

/** `CheckDef` dạng schema (hiển thị ở `project.checks`, Projects › tab Checks). */
export const CheckDefViewSchema = z.strictObject({
  name: CheckNameSchema,
  run: command,
  setup: command.optional(),
  timeoutSec: z.number().int().min(1).max(CHECK_LIMITS.maxTimeoutSec),
  exclusive: CheckNameSchema.optional(),
  continueOnFail: z.boolean(),
  retryOnFlaky: z.number().int().min(0).max(CHECK_LIMITS.maxRetryOnFlaky),
});

/** `checks.yaml` đã parse → danh sách `CheckDef` theo thứ tự khai báo. */
export function checkDefs(file: ChecksFile): CheckDef[] {
  return Object.entries(file.checks).map(([name, d]) => ({
    name,
    run: d.run,
    ...(d.setup === undefined ? {} : { setup: d.setup }),
    timeoutSec: d.timeout,
    ...(d.exclusive === undefined ? {} : { exclusive: d.exclusive === true ? EXCLUSIVE_DEFAULT_GROUP : d.exclusive }),
    continueOnFail: d.continue_on_fail,
    retryOnFlaky: d.retry_on_flaky,
  }));
}

// ───────────────────────── Step `check` (F08 §4.1, §6) ─────────────────────────

/** `with` của `check`: 1–20 tên trong `checks.yaml`, không trùng. */
export const CheckWithSchema = z.strictObject({
  checks: z
    .array(CheckNameSchema)
    .min(1)
    .max(CHECK_LIMITS.maxPerStep)
    .refine((c) => new Set(c).size === c.length, { message: 'duplicate_check' }),
});
export type CheckWith = z.infer<typeof CheckWithSchema>;

/** Mức độ finding (dùng chung với review, F07 R2). */
export const FINDING_SEVERITIES = ['critical', 'major', 'minor', 'info'] as const;
export const FindingSeveritySchema = z.enum(FINDING_SEVERITIES);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;
/** Giới hạn finding của check (02 §6.2). */
export const CHECK_FINDING_LIMITS = { maxFindings: 200, maxMessageBytes: 20 * 1024 } as const;

export const CheckFindingSchema = z.strictObject({
  file: z.string().min(1).max(1000).nullable(),
  line: z.number().int().positive().nullable(),
  severity: FindingSeveritySchema,
  /** ≤ 20 KB UTF-8 (02 §6.2); runner cắt trước khi trả. Khi thành `Finding` của bước (`step.ts`) bước `check` cắt tiếp theo giới hạn ở đó. */
  message: z
    .string()
    .min(1)
    .max(CHECK_FINDING_LIMITS.maxMessageBytes)
    .refine((m) => utf8Bytes(m) <= CHECK_FINDING_LIMITS.maxMessageBytes, { message: 'message_too_large' }),
});
export type CheckFinding = z.infer<typeof CheckFindingSchema>;

export const CHECK_RESULT_STATUSES = ['passed', 'failed', 'env_error', 'cancelled'] as const;
export const CheckRunResultSchema = z.strictObject({
  name: CheckNameSchema,
  status: z.enum(CHECK_RESULT_STATUSES),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
  summary: z.string().max(2000).nullable(),
  findings: z.array(CheckFindingSchema).max(CHECK_FINDING_LIMITS.maxFindings),
  /** File output trong thư mục session (không pipe, 02 §6.2). */
  outputPath: z.string().min(1),
  reason: z.enum(['output_limit', 'timeout']).optional(),
  /** Dùng lại kết quả pass (F08 R5). */
  cached: z.boolean(),
  /** Pass ở lần chạy lại theo `retry_on_flaky` (Q-F08-1). */
  flaky: z.boolean().default(false),
});
export type CheckRunResult = z.infer<typeof CheckRunResultSchema>;

/** Output `check` = `step_runs.output_json` (F08 §6). */
export const CheckStepOutputSchema = z.strictObject({ checkedSha: CommitShaSchema, results: z.array(CheckRunResultSchema).max(CHECK_LIMITS.maxPerStep) });
export type CheckStepOutput = z.infer<typeof CheckStepOutputSchema>;

export interface CheckRunRequest {
  projectId: string;
  sessionSeq: number;
  worktree: string;
  def: CheckDef;
  cacheDirs: readonly string[];
  /** Tên biến env → tên thư mục cache dùng chung (F08 R1b). */
  sharedCache: Readonly<Record<string, string>>;
  signal: AbortSignalLike;
  /** Đang chờ khoá `exclusive` của check khác (R2b). */
  onWait?(holder: { sessionSeq: number; check: string }): void;
}
/** Cây sạch + `setup` + chạy + chạy lại exit 2 / flaky (02 §6, F08 R1–R5); cài ở `adapters/process`. */
export interface CheckRunner {
  run(req: CheckRunRequest): Promise<CheckRunResult>;
}

// ───────────────────────── `.aidev/policy.yaml` (02 §8) ─────────────────────────

export const POLICY_SCHEMA = 'aidev/policy@1' as const;
const glob = z.string().min(1).max(500);
const globs = z.array(glob).max(200);

export const PolicyFileSchema = z.strictObject({
  schema: z.literal(POLICY_SCHEMA),
  protected_paths: globs.default([]),
  /** `glob` hoặc `glob#khoá` (JSON theo khoá, TOML theo bảng). */
  runner_config: globs.default([]),
  /** `allow` vắng = tầng này không khai ngoại lệ; `allow: []` = tầng này bỏ mọi ngoại lệ (xem `mergePolicy`). */
  executables: z.strictObject({ deny_new: globs.default([]), allow: globs.optional() }).default({ deny_new: [] }),
  tests: z
    .strictObject({ forbid_new_skip: z.boolean().default(false), forbid_test_count_drop: z.boolean().default(false) })
    .default({ forbid_new_skip: false, forbid_test_count_drop: false }),
  max_diff_lines: z.number().int().positive().max(1_000_000).optional(),
});
export type PolicyFile = z.infer<typeof PolicyFileSchema>;

/** Policy mặc định built-in (02 §8.1). */
export const DEFAULT_POLICY: PolicyFile = {
  schema: POLICY_SCHEMA,
  protected_paths: ['.github/**', '.gitlab-ci.yml', '.husky/**', '.claude/**', '.aidev/**', '**/.env*', '.gitmodules', '.npmrc', '.yarnrc*', '.cargo/config*'],
  runner_config: ['**/package.json#scripts', '**/tsconfig*.json', '**/vitest.config.*', '**/jest.config.*', '**/conftest.py', '**/pytest.ini', '**/pyproject.toml#tool.pytest'],
  executables: { deny_new: ['**/*.cmd', '**/*.bat', '**/*.ps1', '**/*.exe', '**/*.sh'], allow: ['scripts/**/*.sh'] },
  tests: { forbid_new_skip: true, forbid_test_count_drop: true },
  max_diff_lines: 2000,
};

const union = (...lists: readonly (readonly string[])[]): string[] => [...new Set(lists.flat())];

/**
 * Hợp policy theo thứ tự mặc định ∪ nhóm ∪ commit cấu hình (02 §8.2, §3.9): danh sách cấm hợp lại, cờ `tests` bật ở
 * một tầng là bật, `max_diff_lines` lấy giá trị nhỏ nhất. Tầng sau không bỏ được quy tắc của tầng trước.
 * `executables.allow` là ngoại lệ của `deny_new`: chỉ giữ mục có ở **mọi** tầng có khai báo `allow` (kể cả `allow: []`),
 * nên tầng sau thu hẹp được ngoại lệ nhưng không nới được. Hệ quả: tầng nào khai `allow` mà không chép lại ngoại lệ của
 * mặc định (`scripts/**\/*.sh`) thì ngoại lệ đó mất. Cách hợp này đang chờ Owner xác nhận (plan F08 Q-F08-3).
 */
export function mergePolicy(base: PolicyFile, ...adds: readonly PolicyFile[]): PolicyFile {
  const all = [base, ...adds];
  const limits = all.map((p) => p.max_diff_lines).filter((n): n is number => n !== undefined);
  const allowLayers = all.map((p) => p.executables.allow).filter((a): a is string[] => a !== undefined);
  const first = allowLayers[0];
  const allow = first === undefined ? undefined : first.filter((g) => allowLayers.every((a) => a.includes(g)));
  return {
    schema: POLICY_SCHEMA,
    protected_paths: union(...all.map((p) => p.protected_paths)),
    runner_config: union(...all.map((p) => p.runner_config)),
    executables: { deny_new: union(...all.map((p) => p.executables.deny_new)), ...(allow === undefined ? {} : { allow }) },
    tests: {
      forbid_new_skip: all.some((p) => p.tests.forbid_new_skip),
      forbid_test_count_drop: all.some((p) => p.tests.forbid_test_count_drop),
    },
    ...(limits.length === 0 ? {} : { max_diff_lines: Math.min(...limits) }),
  };
}

// ───────────────────────── Step `policy` (F08 §4.2; kernel tự chèn trước `git.pr`, INV-08) ─────────────────────────

export const POLICY_RULES = [
  'protected_paths',
  'runner_config',
  'executables.deny_new',
  'tests.forbid_new_skip',
  'tests.forbid_test_count_drop',
  'max_diff_lines',
] as const;
export const PolicyRuleSchema = z.enum(POLICY_RULES);
export type PolicyRule = z.infer<typeof PolicyRuleSchema>;
/** Quy tắc heuristic → UI ghi "có thể sai" (02 §8.2). */
export const HEURISTIC_POLICY_RULES: readonly PolicyRule[] = ['tests.forbid_new_skip', 'tests.forbid_test_count_drop'];

export const PolicyViolationSchema = z.strictObject({
  rule: PolicyRuleSchema,
  file: z.string().min(1).max(1000).nullable(),
  detail: z.string().min(1).max(2000),
  heuristic: z.boolean(),
});
export type PolicyViolation = z.infer<typeof PolicyViolationSchema>;
/** `with` của `policy`: rỗng (bước do kernel chèn, không khai báo tay). */
export const PolicyWithSchema = z.strictObject({});
/** Output `policy`: `overridden` = người dùng override có lý do (F08 R10, F09). */
export const PolicyStepOutputSchema = z.strictObject({
  checkedSha: CommitShaSchema,
  violations: z.array(PolicyViolationSchema).max(500),
  overridden: z.boolean(),
});
export type PolicyStepOutput = z.infer<typeof PolicyStepOutputSchema>;
