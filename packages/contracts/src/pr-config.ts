// Khối `pr` của `.aidev/project.yaml` (F10 R6b–R6e, 02 §12.1; T-10-22): loại host, mẫu link, lệnh tạo PR và quy tắc chỗ thế.
// Loại chức năng, không phải ràng buộc: lấy nguyên khối ở commit cấu hình, không hợp với bản nhóm. Chỉ schema + hàm thuần.
import { z } from 'zod';
import { AGENT_ENV_BASE } from './agent-text.ts';

/** Loại host để dựng link; `github` còn là loại duy nhất dùng `gh`. */
export const PR_HOSTS = ['github', 'gitlab', 'bitbucket', 'other'] as const;
export const PrHostSchema = z.enum(PR_HOSTS);
export type PrHost = z.infer<typeof PrHostSchema>;

export const PR_URL_PLACEHOLDERS = ['web', 'base', 'branch'] as const;
export const PR_CREATE_PLACEHOLDERS = ['branch', 'base', 'title', 'body_file'] as const;
/** `maxCommand`: cả lệnh dạng JSON, bằng trần `TrustCommand.run`, để màn tin cậy luôn hiện đủ lệnh. */
export const PR_CONFIG_LIMITS = { maxUrl: 2000, maxArgs: 64, maxArg: 4096, maxCommand: 8000, maxEnv: 10, maxEnvName: 100 } as const;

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

/**
 * Tên không bao giờ giao cho lệnh của project (F10 R6e), kèm lý do hiện ở lỗi cấu hình. Thêm khoá mới của app thì thêm ở đây:
 * engine-host có test đối chiếu với khoá mà các provider khai.
 */
const BLOCKED_ENV: readonly { re: RegExp; why: string }[] = [
  { re: /^(?:ANTHROPIC|CLAUDE|OPENAI|CODEX|TYPESAFE|AIMLAPI)_/i, why: 'là khoá hoặc cấu hình của AI' },
  { re: /^AIDEV_/i, why: 'là biến riêng của app' },
  {
    re: /^(?:(?:GIT|LD|DYLD|ELECTRON)_.*|NODE_OPTIONS|NODE_PATH|PYTHON(?:PATH|HOME|STARTUP)|PERL5(?:OPT|LIB)|RUBY(?:OPT|LIB)|JAVA_TOOL_OPTIONS|BASH_ENV|ENV|NoDefaultCurrentDirectoryInExePath)$/i,
    why: 'làm đổi cách git hoặc chương trình chạy',
  },
];
const BASE_ENV = new Set(AGENT_ENV_BASE.map((n) => n.toUpperCase()));

/** Lỗi của một tên ở `pr.env`; null = hợp lệ. Windows so tên biến không phân biệt hoa thường. */
function envProblem(name: string, index: number, all: readonly string[]): string | null {
  if (!/^[A-Za-z_]\w*$/.test(name)) return `tên biến không hợp lệ: ${name}`;
  const upper = name.toUpperCase();
  const why = BASE_ENV.has(upper) ? 'app đã truyền sẵn biến này' : BLOCKED_ENV.find((b) => b.re.test(name))?.why;
  if (why !== undefined) return `không khai được biến ${name}: ${why}`;
  return all.findIndex((n) => n.toUpperCase() === upper) === index ? null : `biến ${name} khai hai lần`;
}

export const PrConfigSchema = z
  .strictObject({
    host: z.enum(['auto', ...PR_HOSTS]).optional(),
    /** Chỉ với `host: other`. */
    new_url: z.string().min(1).max(PR_CONFIG_LIMITS.maxUrl).optional(),
    create: z.array(arg).min(1).max(PR_CONFIG_LIMITS.maxArgs).optional(),
    /** Tên biến môi trường của máy truyền cho `create`; không bao giờ là giá trị (T-10-52). */
    env: z.array(z.string().min(1).max(PR_CONFIG_LIMITS.maxEnvName)).min(1).max(PR_CONFIG_LIMITS.maxEnv).optional(),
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
    if (pr.env && !pr.create) ctx.addIssue({ code: 'custom', path: ['env'], message: 'chỉ dùng cùng create' });
    pr.env?.forEach((name, i, all) => {
      const message = envProblem(name, i, all);
      if (message !== null) ctx.addIssue({ code: 'custom', path: ['env', i], message });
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
  /** Biến khai ở `pr.env`, và máy này đã có chưa; không có giá trị. */
  env: z.array(z.strictObject({ name: z.string(), present: z.boolean() })).max(PR_CONFIG_LIMITS.maxEnv).optional(),
});
export type PrConfigView = z.infer<typeof PrConfigViewSchema>;
