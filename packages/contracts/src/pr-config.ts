// Khối `pr` của `.aidev/project.yaml` (F10 R6b–R6e, 02 §12.1; T-10-22): loại host, mẫu link, lệnh tạo PR và quy tắc chỗ thế.
// Loại chức năng, không phải ràng buộc: lấy nguyên khối ở commit cấu hình, không hợp với bản nhóm. Chỉ schema + hàm thuần.
import { z } from 'zod';

/** Loại host để dựng link; `github` còn là loại duy nhất dùng `gh`. */
export const PR_HOSTS = ['github', 'gitlab', 'bitbucket', 'other'] as const;
export const PrHostSchema = z.enum(PR_HOSTS);
export type PrHost = z.infer<typeof PrHostSchema>;

export const PR_URL_PLACEHOLDERS = ['web', 'base', 'branch'] as const;
export const PR_CREATE_PLACEHOLDERS = ['branch', 'base', 'title', 'body_file'] as const;
/** `maxCommand`: cả lệnh dạng JSON, bằng trần `TrustCommand.run`, để màn tin cậy luôn hiện đủ lệnh. */
export const PR_CONFIG_LIMITS = { maxUrl: 2000, maxArgs: 64, maxArg: 4096, maxCommand: 8000 } as const;

const PLACEHOLDER = /\{([A-Za-z_][\w-]*)\}/g;
const unknownPlaceholder = (text: string, known: readonly string[]): string | undefined =>
  [...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '').find((name) => !known.includes(name));

/** Lỗi của một đối số `pr.create`; null = hợp lệ. Chỗ thế phải đứng sau phần chữ cố định có ký tự khác `-` (R6e). */
function argProblem(arg: string, index: number): string | null {
  const unknown = unknownPlaceholder(arg, PR_CREATE_PLACEHOLDERS);
  if (unknown !== undefined) return `chỗ thế lạ {${unknown}}`;
  const at = arg.search(/\{(?:branch|base|title|body_file)\}/);
  if (at === -1) return null;
  if (index === 0) return 'tên chương trình không nhận chỗ thế';
  return /[^-]/.test(arg.slice(0, at)) ? null : 'chỗ thế phải đứng sau phần chữ cố định, ví dụ --title={title}';
}

/** Lỗi của mẫu link; null = hợp lệ. */
function urlProblem(url: string): string | null {
  const unknown = unknownPlaceholder(url, PR_URL_PLACEHOLDERS);
  if (unknown !== undefined) return `chỗ thế lạ {${unknown}}`;
  if (!/^(?:\{web\}|https:\/\/)/.test(url)) return 'phải bắt đầu bằng {web} hoặc https://';
  const sample = url.replaceAll('{web}', 'https://git.example/team/app').replaceAll('{base}', 'main').replaceAll('{branch}', 'work');
  return z.url().safeParse(sample).success && !/\s/.test(url) ? null : 'không phải địa chỉ hợp lệ';
}

/** Đối số argv, không qua shell; ký tự NUL không truyền được cho tiến trình. */
const arg = z.string().min(1).max(PR_CONFIG_LIMITS.maxArg).refine((a) => !a.includes('\0'), { message: 'ký tự NUL' });

export const PrConfigSchema = z
  .strictObject({
    host: z.enum(['auto', ...PR_HOSTS]).optional(),
    /** Chỉ với `host: other`. */
    new_url: z.string().min(1).max(PR_CONFIG_LIMITS.maxUrl).optional(),
    create: z.array(arg).min(1).max(PR_CONFIG_LIMITS.maxArgs).optional(),
  })
  .superRefine((pr, ctx) => {
    if (pr.new_url !== undefined) {
      const message = pr.host === 'other' ? urlProblem(pr.new_url) : 'chỉ dùng với host: other';
      if (message !== null) ctx.addIssue({ code: 'custom', path: ['new_url'], message });
    }
    pr.create?.forEach((a, i) => {
      const message = argProblem(a, i);
      if (message !== null) ctx.addIssue({ code: 'custom', path: ['create', i], message });
    });
    if (pr.create && JSON.stringify(pr.create).length > PR_CONFIG_LIMITS.maxCommand) {
      ctx.addIssue({ code: 'custom', path: ['create'], message: `lệnh dài quá ${PR_CONFIG_LIMITS.maxCommand} ký tự` });
    }
  });
export type PrConfig = z.infer<typeof PrConfigSchema>;

/** Cách tạo PR sẽ thử trước (R6). */
export const PR_METHODS = ['command', 'gh', 'link'] as const;

/** `pr` của `project.config` (F10 §6): cho dòng "Tạo PR" ở tab Tổng quan, chỉ xem. */
export const PrConfigViewSchema = z.strictObject({
  /** Như khai báo; không khai báo = `auto`. */
  host: z.enum(['auto', ...PR_HOSTS]),
  /** Loại host sau khi đoán; null = project không có remote. */
  resolvedHost: PrHostSchema.nullable(),
  method: z.enum(PR_METHODS),
  /** Lệnh đúng như khai báo, chưa thế giá trị; chỉ có khi khai báo. */
  create: z.array(z.string()).min(1).max(PR_CONFIG_LIMITS.maxArgs).optional(),
});
export type PrConfigView = z.infer<typeof PrConfigViewSchema>;
