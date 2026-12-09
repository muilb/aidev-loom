// Command / query phía project (F12 §6, F04 §6 `project.files`, F01 §6 badge). 02 §11.
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { EmptyInputSchema, OkOutputSchema, ProjectRefSchema, endpoint } from './endpoint.ts';
import { ProjectHealthSchema } from './session-views.ts';

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();
const PathSchema = z.string().min(1).max(4096);

export const ProjectNameSchema = z.string().trim().min(1).max(200);
export const BranchNameSchema = z.string().min(1).max(255);

/** Project như màn Projects hiển thị (F12 R22, R23 tab Tổng quan). */
export const ProjectSchema = z.strictObject({
  id: IdSchema,
  name: ProjectNameSchema,
  /** Đường dẫn gốc repo (Windows: có thể có khoảng trắng, Unicode — NFR-08). */
  path: PathSchema,
  createdAt: TimestampSchema,
  /** URL remote `origin` đã che thông tin đăng nhập; null = không có remote. */
  remote: z.string().max(2048).nullable(),
  /** Branch base mặc định (F12 R3); null = chưa xác định. */
  baseBranch: BranchNameSchema.nullable(),
  lastFetchAt: TimestampSchema.nullable(),
  /** Danh tính git dùng cho commit (F12 R3c); null = thiếu. */
  identity: z.strictObject({ name: z.string().max(200), email: z.string().max(320) }).nullable(),
  /** Đã bấm "Tin cậy" với tập lệnh hiện tại (F12 R2). */
  trusted: z.boolean(),
  health: ProjectHealthSchema,
});
export type Project = z.infer<typeof ProjectSchema>;

export const ProjectListItemSchema = z.strictObject({ project: ProjectSchema, running: count, waiting: count });

/** Cảnh báo khi thêm project (F12 R1): thêm được, sửa sau. */
export const REGISTER_WARNINGS = ['identity_missing', 'no_remote', 'no_remote_default_branch', 'lfs_missing', 'submodules', 'fetch_failed'] as const;

/** Lệnh khai báo trong `.aidev/` sẽ chạy trên máy (F12 R2, INV-21). */
export const TrustCommandSchema = z.strictObject({
  kind: z.enum(['check.run', 'check.setup', 'guard.run']),
  name: z.string().min(1).max(100),
  run: z.string().max(8000),
  file: z.string().max(260),
});

/** Màn xác nhận khi thêm / tin cậy (F12 R2): cấu hình đọc từ commit cấu hình + toàn bộ lệnh + hash của tập lệnh. */
export const TrustReviewSchema = z.strictObject({
  configSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  files: z.array(z.string().max(260)).max(500),
  commands: z.array(TrustCommandSchema).max(500),
  commandsHash: sha256,
});

/**
 * `project.register` (F12 R1). Lỗi: không phải gốc repo → `invalid_input` reason `not_repo_root`, `details.repoRoot`
 * (AC-12-01); chưa có commit → reason `no_commits`; trùng → `conflict` reason `duplicate`.
 */
export const ProjectRegisterInputSchema = z.strictObject({ path: PathSchema, name: ProjectNameSchema.optional() });
export const ProjectRegisterOutputSchema = z.strictObject({
  project: ProjectSchema,
  warnings: z.array(z.enum(REGISTER_WARNINGS)).max(REGISTER_WARNINGS.length),
  trust: TrustReviewSchema,
});

export const ProjectUpdateInputSchema = z.strictObject({ projectId: IdSchema, name: ProjectNameSchema.optional(), baseBranch: BranchNameSchema.optional() });
export const ProjectTrustInputSchema = z.strictObject({ projectId: IdSchema, commandsHash: sha256 });
const ProjectOutputSchema = z.strictObject({ project: ProjectSchema });

/** Gợi ý `@` tối đa 50 mục (F04 §6). */
export const PROJECT_FILES_MAX = 50;

/**
 * `project.files` (F04 R4): đường dẫn tương đối (dấu `/`) bắt đầu bằng `prefix`, chỉ trong `readScope`;
 * đã bỏ file nhạy cảm (02 §7.3) và file bị `.gitignore`.
 */
export const ProjectFilesInputSchema = z.strictObject({
  projectId: IdSchema,
  prefix: z.string().max(1024).default(''),
  limit: z.number().int().min(1).max(PROJECT_FILES_MAX).default(PROJECT_FILES_MAX),
});
export const ProjectFilesOutputSchema = z.strictObject({
  items: z.array(z.strictObject({ path: z.string().min(1).max(1024), kind: z.enum(['file', 'dir']) })).max(PROJECT_FILES_MAX),
});

export const projectCommands = {
  'project.register': endpoint(ProjectRegisterInputSchema, ProjectRegisterOutputSchema),
  'project.update': endpoint(ProjectUpdateInputSchema, ProjectOutputSchema),
  'project.remove': endpoint(ProjectRefSchema, OkOutputSchema),
  'project.trust': endpoint(ProjectTrustInputSchema, ProjectOutputSchema),
  'project.fetch': endpoint(ProjectRefSchema, ProjectOutputSchema),
} as const;

export const projectQueries = {
  'projects.list': endpoint(EmptyInputSchema, z.strictObject({ items: z.array(ProjectListItemSchema).max(500) })),
  'projects.health': endpoint(
    z.strictObject({ projectId: IdSchema.optional() }),
    z.strictObject({ items: z.array(z.strictObject({ projectId: IdSchema, health: ProjectHealthSchema })).max(500) }),
  ),
  'project.files': endpoint(ProjectFilesInputSchema, ProjectFilesOutputSchema),
} as const;
