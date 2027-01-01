// Mục lục của repo, để đưa quy trình có sẵn vào "Soạn workflow" (F05 R13, AC-05-24; T-05-49): lệnh, skill, tài liệu Markdown ở commit cấu
// hình. Hai bước: xem danh sách rồi chọn file, sau đó đọc tiêu đề và quét những thứ file dựa vào. Chỉ đọc, chỉ gọi từ giao diện.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { endpoint } from './endpoint.ts';
import { CommitShaSchema } from './trust.ts';

/** `pick`: số file một lần đọc. `listed`: số dòng của danh sách. `fileBytes`: file lớn hơn thì không đọc. `headings`, `uses`: mỗi file. */
export const REPO_OUTLINE_LIMITS = { pick: 60, listed: 2_000, fileBytes: 256 * 1024, headings: 200, uses: 50, hooks: 50, text: 200 } as const;

/** Thứ tự này cũng là thứ tự xếp trong danh sách. */
export const REPO_SOURCE_KINDS = ['command', 'skill', 'doc'] as const;

/**
 * Thứ mà file dựa vào, tìm theo mẫu chữ nên có thể sót. `script`, `template`: file có thật trong repo. App không cho agent dùng `agent`
 * (agent con), `hook`, `mcp`, `web`, `shell` (lệnh nhúng trong Markdown); `question`: hỏi người dùng giữa lượt; `model`: chỉ định model.
 */
export const REPO_USE_KINDS = ['script', 'template', 'agent', 'hook', 'question', 'model', 'mcp', 'web', 'shell'] as const;

const count = z.number().int().nonnegative();
const text = z.string().min(1).max(REPO_OUTLINE_LIMITS.text);
/** Đường dẫn từ gốc repo, đúng như trong commit; chỉ dùng để tìm trong danh sách, không bao giờ mở thẳng trên đĩa. */
const path = z.string().min(1).max(1024);
const unique = (list: readonly string[]): boolean => new Set(list).size === list.length;

export const RepoSourceSchema = z.strictObject({
  path,
  kind: z.enum(REPO_SOURCE_KINDS),
  /** Tên gọi của lệnh hay skill; tài liệu thì không có. */
  name: z.string().min(1).max(1024).optional(),
  bytes: count,
});
export type RepoSource = z.infer<typeof RepoSourceSchema>;

export const RepoUseSchema = z.strictObject({ kind: z.enum(REPO_USE_KINDS), what: text, line: z.number().int().positive() });
export type RepoUse = z.infer<typeof RepoUseSchema>;

export const RepoOutlineFileSchema = RepoSourceSchema.extend({
  /** Vắng = đọc được. `too_large`: quá `fileBytes`; `not_text`: không phải UTF-8. Khi đó hai danh sách dưới rỗng. */
  unread: z.enum(['too_large', 'not_text']).optional(),
  headings: z.array(z.strictObject({ level: z.number().int().min(1).max(6), text, line: z.number().int().positive() })).max(REPO_OUTLINE_LIMITS.headings),
  uses: z.array(RepoUseSchema).max(REPO_OUTLINE_LIMITS.uses),
  /** Số tiêu đề và số thứ dựa vào không trả về vì quá trần. */
  moreHeadings: count,
  moreUses: count,
});
export type RepoOutlineFile = z.infer<typeof RepoOutlineFileSchema>;

export const repoOutlineQueries = {
  /** `configSha` null = project chưa có commit. `left`: số file không có trong danh sách vì quá trần. */
  'workflow.repoSources': endpoint(
    z.strictObject({ projectId: IdSchema }),
    z.strictObject({ configSha: CommitShaSchema.nullable(), files: z.array(RepoSourceSchema).max(REPO_OUTLINE_LIMITS.listed), left: count }),
  ),
  /**
   * `missing`: đường dẫn không có trong danh sách ở commit `configSha` của lần đọc này. `hooks`: hook khai trong `.claude/settings.json` của
   * repo, chạy với mọi lệnh khi dùng ngoài app.
   */
  'workflow.repoOutline': endpoint(
    z.strictObject({ projectId: IdSchema, paths: z.array(path).min(1).max(REPO_OUTLINE_LIMITS.pick).refine(unique, { message: 'duplicate_path' }) }),
    z.strictObject({
      configSha: CommitShaSchema.nullable(),
      files: z.array(RepoOutlineFileSchema).max(REPO_OUTLINE_LIMITS.pick),
      missing: z.array(path).max(REPO_OUTLINE_LIMITS.pick),
      hooks: z.array(z.strictObject({ event: text, matcher: z.string().max(REPO_OUTLINE_LIMITS.text) })).max(REPO_OUTLINE_LIMITS.hooks),
    }),
  ),
} as const;
