// Contract F08 phía engine: `.aidev/checks.yaml` (`aidev/checks@1`, 02 §6.1, Q-F08-1), `.aidev/policy.yaml`
// (`aidev/policy@1`, 02 §8.1) + mặc định built-in + hợp chỉ thêm (02 §8.2, §3.9), `with` / output của step `check` và
// `policy` (F08 §6), port `CheckRunner` (cài ở `adapters/process`), `CheckGateway` / `PolicyPort` (cài ở `engine-host`).
// Chỉ type + schema + hàm thuần.
import { z } from 'zod';
import { CommitShaSchema, UntrustedCommandDiffSchema } from './api/trust.ts';
import { type AbortSignalLike, IdSchema } from './common.ts';
import { CONFIG_FILES } from './config-files.ts';
import { utf8Bytes } from './memory.ts';
import { FindingSeveritySchema } from './finding.ts';
import type { CheckRunner } from './step.ts';
import { StepIdSchema } from './workflow.ts';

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
  'bun.lock', 'bun.lockb', 'composer.lock', // thêm ở cuối để repo không có chúng giữ nguyên hash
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
  /** File khai check này, để so đúng tập đã tin cậy (INV-21); vắng = `checks.yaml` (02 §3.9). */
  file?: string;
}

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
/** Check đã chạy xong (02 §10.3): pass, hoặc trượt theo exit code. Quá giờ, quá output, lỗi môi trường, bị huỷ là chưa xong. */
export const checkCompleted = (r: Pick<CheckRunResult, 'status' | 'reason'>): boolean => r.status === 'passed' || (r.status === 'failed' && r.reason === undefined);

/**
 * Output `check` = `step_runs.output_json` (F08 §6). `untrustedCommand`: chỉ khi bước `failed: config_error` vì
 * `ChecksRunner` từ chối lệnh chưa tin cậy (`untrusted_command`, F08 R1c); `results` = các check đã chạy trước đó.
 */
export const CheckStepOutputSchema = z.strictObject({
  checkedSha: CommitShaSchema,
  results: z.array(CheckRunResultSchema).max(CHECK_LIMITS.maxPerStep),
  untrustedCommand: UntrustedCommandDiffSchema.optional(),
});
export type CheckStepOutput = z.infer<typeof CheckStepOutputSchema>;

/**
 * Payload event `check_result` (F13 R1): một event cho mỗi lần chạy bước `check` có ít nhất một check đã chạy. Chỉ số liệu:
 * không có `summary`, nội dung finding, đường dẫn file output hay lệnh (F13 R2); bản đủ ở `step_runs.output_json`
 * của `stepRunId`. 20 check, tên dài nhất, vẫn ≤ 8 KB.
 */
export const CheckResultPayloadSchema = z.strictObject({
  stepRunId: IdSchema,
  stepId: StepIdSchema,
  checkedSha: CommitShaSchema,
  /** Kết quả của bước; lý do trượt ở `step_finished.reason`. */
  status: z.enum(['passed', 'failed']),
  results: z
    .array(
      z.strictObject({
        ...CheckRunResultSchema.pick({ name: true, status: true, exitCode: true, durationMs: true, reason: true, cached: true }).shape,
        flaky: z.boolean(),
        /** Số finding của check. */
        findings: z.number().int().nonnegative().max(CHECK_FINDING_LIMITS.maxFindings),
      }),
    )
    .min(1)
    .max(CHECK_LIMITS.maxPerStep),
});
export type CheckResultPayload = z.infer<typeof CheckResultPayloadSchema>;

/** Request của `CheckRunner` (plan F08 §2); tín hiệu huỷ là tham số thứ hai của `CheckRunner.run` (`step.ts`). */
export interface CheckRunRequest {
  projectId: string;
  sessionSeq: number;
  worktree: string;
  def: CheckDef;
  cacheDirs: readonly string[];
  /** Tên biến env → tên thư mục cache dùng chung (F08 R1b). */
  sharedCache: Readonly<Record<string, string>>;
  /** Đang chờ khoá `exclusive` của check khác (R2b). */
  onWait?(holder: { sessionSeq: number; check: string }): void;
}
/**
 * `CheckRunner` của F08 (`CheckRunner` chung khai ở `step.ts`, T-06-16): cây sạch + `setup` + chạy + chạy lại exit 2 /
 * flaky (02 §6, F08 R1–R5); cài ở `adapters/process`. `setup` / `run` chưa tin cậy (INV-21) → `run` reject bằng lỗi
 * `untrusted_command` (`isUntrustedCommand`, `api/trust.ts`), không chạy gì.
 */
export type ChecksRunner = CheckRunner<CheckRunRequest, CheckRunResult>;

/**
 * Định nghĩa check của session cho các tên trong `with.checks` (đúng thứ tự), lấy từ `checks.yaml` ở commit cấu hình
 * của session (02 §3.9): `cacheDirs` / `sharedCache` cấp file, bước `check` chép vào mỗi `CheckRunRequest`.
 */
export interface CheckPlan {
  defs: readonly CheckDef[];
  cacheDirs: readonly string[];
  sharedCache: Readonly<Record<string, string>>;
}
/** Kết quả `CheckGateway.prepare`: `ok: false` = lỗi cấu hình (file thiếu / sai schema, tên lạ) → bước `failed: config_error`. */
export type CheckPrepared = ({ ok: true } & CheckPlan) | { ok: false; message: string };

/** Tiền tố `message` của `CheckPrepared` khi tên trong `with.checks` không có trong `checks.yaml` (`check_unknown: <tên>`). */
export const CHECK_UNKNOWN = 'check_unknown';

/**
 * `ctx.checks` của bước `check` (F08 R1, R1c, R5; T-08-05): `ChecksRunner` (engine-host đã bọc kiểm tin cậy và cache
 * kết quả pass) kèm `prepare(names)` đọc `checks.yaml` ở commit cấu hình của session, không đọc cây làm việc (agent
 * sửa `.aidev/` trong worktree không đổi được check). `prepare` reject hay trả `ok: false` → bước `failed: config_error`.
 * `prepare` tuỳ chọn để gateway chưa nối (step type khác, fake trong test) vẫn hợp `StepContextPorts.checks`; bước
 * `check` gặp gateway thiếu `prepare` → `failed: internal_error`.
 * `policy` (F08 R8, R11; T-08-08): cổng dữ liệu của bước `policy` (`PolicyPort`), cũng tuỳ chọn; bước `policy` gặp
 * gateway thiếu `policy` → `failed: internal_error`.
 */
export interface CheckGateway extends ChecksRunner {
  prepare?(names: readonly string[]): Promise<CheckPrepared>;
  policy?: PolicyPort;
}

/**
 * `checks.yaml` đã parse → `CheckPlan` cho `names` theo đúng thứ tự `names` (hàm thuần cho `CheckGateway.prepare`).
 * `path` = file đã đọc, ghi vào từng check. Tên đầu tiên không có trong file → `{ok: false, message: 'check_unknown: <tên>'}`.
 */
export function planChecks(file: ChecksFile, names: readonly string[], path?: string): CheckPrepared {
  const all = new Map(checkDefs(file).map((def) => [def.name, def]));
  const defs: CheckDef[] = [];
  for (const name of names) {
    const def = all.get(name);
    if (!def) return { ok: false, message: `${CHECK_UNKNOWN}: ${name}` };
    defs.push(path === undefined || path === CONFIG_FILES.checks ? def : { ...def, file: path });
  }
  return { ok: true, defs, cacheDirs: file.cache_dirs, sharedCache: file.shared_cache };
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
  /** `allow` = ngoại lệ của `deny_new`; hợp qua mọi tầng như danh sách cấm (xem `mergePolicy`). */
  executables: z.strictObject({ deny_new: globs.default([]), allow: globs.default([]) }).default({ deny_new: [], allow: [] }),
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
 * `executables.allow` (ngoại lệ của `deny_new`) cũng hợp lại: tầng nào cũng thêm được ngoại lệ (Owner chốt Q-F08-3,
 * 2026-12-16). Agent không tự nới được vì policy đọc từ commit cấu hình và `.aidev/**` nằm trong `protected_paths`.
 */
export function mergePolicy(base: PolicyFile, ...adds: readonly PolicyFile[]): PolicyFile {
  const all = [base, ...adds];
  const limits = all.map((p) => p.max_diff_lines).filter((n): n is number => n !== undefined);
  return {
    schema: POLICY_SCHEMA,
    protected_paths: union(...all.map((p) => p.protected_paths)),
    runner_config: union(...all.map((p) => p.runner_config)),
    executables: { deny_new: union(...all.map((p) => p.executables.deny_new)), allow: union(...all.map((p) => p.executables.allow)) },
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

/**
 * Payload event `policy_result` (F13 R1): một event cho mỗi lần bước `policy` kiểm xong diff, ghi lúc có kết quả, trước khi
 * người quyết định (override ghi `policy_override`, từ chối ghi `approval_decided`). Chỉ số vi phạm và tên quy tắc: `detail` có thể
 * chứa nội dung file, nên không đưa vào event (F13 R2); bản đủ ở `step_runs.output_json` của `stepRunId`.
 */
export const PolicyResultPayloadSchema = z
  .strictObject({
    stepRunId: IdSchema,
    stepId: StepIdSchema,
    checkedSha: CommitShaSchema,
    status: z.enum(['passed', 'violations']),
    violations: z.number().int().nonnegative(),
    /** Các quy tắc bị vi phạm, không trùng. */
    rules: z.array(PolicyRuleSchema).max(POLICY_RULES.length),
  })
  .refine((p) => (p.status === 'violations') === p.violations > 0 && p.violations > 0 === p.rules.length > 0, { message: 'status_mismatch' });
export type PolicyResultPayload = z.infer<typeof PolicyResultPayloadSchema>;

/** Một dòng của `git diff --raw -z` + numstat (+ nội dung khi cần) cho bước `policy`. Đường dẫn theo git: `/`, tương đối gốc repo. */
export interface PolicyDiffEntry {
  /** A thêm, M sửa, D xoá, R đổi tên, C chép, T đổi loại (vd file ↔ gitlink). */
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
  /** Đường dẫn sau (với D: đường dẫn đã xoá). */
  path: string;
  /** Đường dẫn trước khi đổi tên / chép; `null` với A / M / D / T. */
  oldPath: string | null;
  /** Mode git 6 chữ số (`000000` khi chưa có / đã xoá, `160000` = gitlink submodule). */
  oldMode: string;
  newMode: string;
  /** Numstat; `null` = file nhị phân. */
  added: number | null;
  deleted: number | null;
  /** Khi `added` / `deleted` null: số dòng của nội dung trước cộng sau; null hay vắng = không đếm được. */
  lines?: number | null;
  /**
   * Nội dung ở base / ở `checkedSha` (`null` khi không có file) — chỉ cần với file quy tắc cần nội dung. `undefined` = chưa
   * nạp được: quy tắc `glob#khoá` coi là đã sửa (fail closed).
   */
  before?: string | null;
  after?: string | null;
}

/**
 * Dữ liệu bước `policy` cần (`CheckGateway.policy`, F08 R8, R11; T-08-08), engine-host cài: khe `policy` của snapshot,
 * `checkedSha` của `check` passed cuối, `memory_commits`, và đọc diff / nội dung / commit qua git ghim vào worktree session.
 */
export interface PolicyPort {
  /** Khe `policy` của snapshot session (policy đã hợp lúc tạo, T-08-12; INV-04). `undefined` = snapshot không có khe. */
  snapshotPolicy(): unknown;
  /** `checkedSha` của step run `check` passed gần nhất của session; `null` = chưa có (workflow chỉ có `review`). */
  lastCheckedSha(): string | null;
  /** `memory_commits` của session: sha → `content_hash` đã duyệt (02 §8.2; Phase 2 rỗng, F15 là Phase 3). */
  approvedMemory(): ReadonlyMap<string, string>;
  /** Diff `from..to` (`diff --raw -z` + numstat, chưa có nội dung). */
  diff(from: string, to: string, signal?: AbortSignalLike): Promise<PolicyDiffEntry[]>;
  /** Nội dung `path` ở commit `sha`; `null` = không có / gitlink / quá lớn. */
  show(sha: string, path: string, signal?: AbortSignalLike): Promise<string | null>;
  /** Commit `ancestor` nằm trong lịch sử của `sha`, kể cả chính nó. */
  isAncestor(ancestor: string, sha: string, signal?: AbortSignalLike): Promise<boolean>;
  /** Commit trong `from..to` (cũ trước) kèm file mỗi commit chạm. */
  commits(from: string, to: string, signal?: AbortSignalLike): Promise<{ sha: string; files: string[] }[]>;
}
