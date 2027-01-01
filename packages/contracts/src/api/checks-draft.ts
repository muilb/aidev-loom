// Đề xuất `checks.yaml` từ repo (F08 R12–R16, §6; T-08-24): dò lệnh, kiểm bản nháp, lưu vào thư mục repo. Chạy thử là
// `project.selfTestChecks` với `draft` (`api/project.ts`). Chỉ type + schema.
import { z } from 'zod';
import { CHECK_LIMITS, CHECK_RESULT_STATUSES, CheckNameSchema } from '../checks.ts';
import { IdSchema } from '../common.ts';
import { CONFIG_FILES } from '../config-files.ts';
import { utf8Bytes } from '../memory.ts';
import { ChecksFileViewSchema } from './checks-view.ts';
import { endpoint, ProjectRefSchema } from './endpoint.ts';
import { CommitShaSchema } from './trust.ts';

/** Trần của bản nháp (bằng trần khi app đọc file ở commit), số lỗi trả về, độ dài nội dung script. */
export const CHECKS_DRAFT_LIMITS = { maxBytes: 64 * 1024, maxErrors: 100, maxScript: 256 * 1024 } as const;
/** Đường dẫn duy nhất `project.writeChecksDraft` ghi (R16). */
export const CHECKS_DRAFT_PATH = CONFIG_FILES.checks;

/** Hệ dò được, cũng là tiền tố tên check khi repo có nhiều hệ (`node-unit`). */
export const CHECKS_ECOSYSTEMS = ['node', 'php', 'java', 'dotnet', 'python', 'go', 'rust'] as const;
/** Ghi chú của R13; UI đổi mã thành câu. `file_skipped`: file quá cỡ hoặc không đọc được nên bỏ qua. */
export const CHECKS_PROPOSAL_NOTES = [
  'no_test_script', 'no_lockfile', 'multiple_lockfiles', 'maven_over_gradle', 'multiple_solutions', 'file_skipped', 'unrecognized',
] as const;

const field = z.enum(['setup', 'run']);
const repoFile = z.string().min(1).max(260);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
/** Mỗi check có tối đa hai lệnh. */
const MAX_COMMANDS = CHECK_LIMITS.maxChecks * 2;

export const ChecksDraftYamlSchema = z
  .string()
  .max(CHECKS_DRAFT_LIMITS.maxBytes)
  .refine((y) => utf8Bytes(y) <= CHECKS_DRAFT_LIMITS.maxBytes, { message: 'draft_too_large' });

/** Bản nháp để chạy thử (R15): `confirmedHash` = `draftHash`, `configSha` = commit, đều là thứ hộp xác nhận đã hiện. */
export const ChecksDraftRunSchema = z.strictObject({ yaml: ChecksDraftYamlSchema, confirmedHash: hex64, configSha: CommitShaSchema });

export const ProjectProposeChecksOutputSchema = z.strictObject({
  configSha: CommitShaSchema,
  yaml: ChecksDraftYamlSchema,
  /** Nguồn của từng lệnh đề xuất; `key` như `scripts.test`, vắng = chỉ dựa vào việc có file. */
  sources: z.array(z.strictObject({ check: CheckNameSchema, field, file: repoFile, key: z.string().min(1).max(200).optional() })).max(MAX_COMMANDS),
  notes: z.array(z.enum(CHECKS_PROPOSAL_NOTES)).max(CHECKS_PROPOSAL_NOTES.length),
  recognized: z.array(z.enum(CHECKS_ECOSYSTEMS)).max(CHECKS_ECOSYSTEMS.length),
});

const ChecksDraftInputSchema = z.strictObject({ projectId: IdSchema, yaml: ChecksDraftYamlSchema });
/**
 * `reason` của `conflict` khi lưu (R16); trường hợp nào cũng không ghi gì: `yaml` khác bản đang hiện; thư mục repo đã có file; `.aidev` là
 * symlink, junction hoặc một file.
 */
export const CHECKS_SAVE_CONFLICTS = ['draft_changed', 'checks_exists', 'checks_dir_linked'] as const;
export type ChecksSaveConflict = (typeof CHECKS_SAVE_CONFLICTS)[number];

/** Lưu bản nháp (R16): `draftHash` = mã của bản màn hình đang hiện (`project.checkDraft`). */
export const ChecksDraftWriteInputSchema = ChecksDraftInputSchema.extend({ draftHash: hex64 });

export const ChecksDraftCommandSchema = z.strictObject({
  check: CheckNameSchema,
  field,
  /** Nguyên văn, không rút gọn (R15). */
  command: z.string().min(1).max(CHECK_LIMITS.maxCommand),
  /** Lệnh gọi thẳng một file của repo → nhãn "chạy file của repo". */
  repoFile: repoFile.optional(),
  /** Lệnh gọi script của `package.json` / `composer.json`, nội dung ở commit cấu hình → nhãn "chạy script của repo". */
  repoScript: z.strictObject({ file: repoFile, name: z.string().min(1).max(200), text: z.string().max(CHECKS_DRAFT_LIMITS.maxScript) }).optional(),
});

/** Có `errors` thì `commands` rỗng (R14); cả hai rỗng = bản nháp chưa có check nào. */
export const ProjectCheckDraftOutputSchema = z
  .strictObject({
    commands: z.array(ChecksDraftCommandSchema).max(MAX_COMMANDS),
    /** SHA-256 của `yaml` (UTF-8). */
    draftHash: hex64,
    errors: z.array(z.strictObject({ line: z.number().int().positive(), message: z.string().min(1).max(1000) })).max(CHECKS_DRAFT_LIMITS.maxErrors),
    /**
     * Mọi thiết lập sẽ có hiệu lực khi chạy thử, để hộp xác nhận hiện cạnh từng lệnh (R15). Chỉ có khi `commands` có lệnh. Có lệnh mà
     * vắng trường này = engine bản cũ: màn hình không cho chạy thử, vì chưa hiện đủ thứ sẽ chạy.
     */
    file: ChecksFileViewSchema.optional(),
  })
  .refine((o) => o.errors.length === 0 || o.commands.length === 0, { message: 'commands_with_errors' })
  .refine((o) => o.commands.length > 0 || o.file === undefined, { message: 'file_without_commands', path: ['file'] });

/**
 * Payload event `checks_draft_tested` (F13 R1, ADR-020): một event mỗi lần chạy thử, không có lệnh hay output. `results`
 * rỗng khi người dùng dừng trước check đầu tiên. 50 check, tên dài nhất, vẫn ≤ 8 KB.
 */
export const ChecksDraftTestedPayloadSchema = z.strictObject({
  projectId: IdSchema,
  configSha: CommitShaSchema,
  draftHash: hex64,
  results: z.array(z.strictObject({ name: CheckNameSchema, status: z.enum(CHECK_RESULT_STATUSES) })).max(CHECK_LIMITS.maxChecks),
});

export const checksDraftCommands = {
  /** R16: tạo `.aidev/checks.yaml` trong thư mục repo, không ghi đè. File đã có, `.aidev` là symlink / junction → `conflict`. */
  'project.writeChecksDraft': endpoint(ChecksDraftWriteInputSchema, z.strictObject({ path: z.literal(CHECKS_DRAFT_PATH) })),
  /** Nút Dừng của Self-test và Chạy thử (R7, R15): dừng cả cây tiến trình. Không có gì đang chạy → `cancelled: false`. */
  'project.cancelSelfTest': endpoint(ProjectRefSchema, z.strictObject({ cancelled: z.boolean() })),
} as const;

export const checksDraftQueries = {
  /** R13: chỉ đọc file ở commit cấu hình. Commit đó đã có `checks.yaml` → `conflict`. */
  'project.proposeChecks': endpoint(ProjectRefSchema, ProjectProposeChecksOutputSchema),
  /** R14: kiểm bản nháp, không chạy gì. */
  'project.checkDraft': endpoint(ChecksDraftInputSchema, ProjectCheckDraftOutputSchema),
} as const;
