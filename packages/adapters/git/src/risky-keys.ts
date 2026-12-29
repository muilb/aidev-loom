// Khoá cấu hình git mà config guard so quanh bước agent (review #225; danh sách tách khỏi `config-guard.ts`).
import type { GitConfigValue } from '@aidev/contracts';

/**
 * Khoá quyết định git chuyển đổi file thế nào khi so với HEAD (T-08-04): nơi đọc thuộc tính ngoài `.gitattributes` của cây
 * (`attributes-guard.ts`), CRLF, symlink và quyền chạy. Ảnh chụp cũ còn lưu không ghi các khoá này.
 */
export const CONVERSION_KEYS: readonly RegExp[] = [/^core\.(attributesfile|autocrlf|eol|symlinks|filemode)$/, /^attr\.tree$/];
/** Giá trị `git init` tự ghi vào config của mọi repo: ảnh chụp cũ mà nay thấy đúng giá trị này thì không coi là đổi. */
const INIT_VALUES: Readonly<Record<string, string>> = process.platform === 'win32' ? { 'core.filemode': 'false', 'core.symlinks': 'false' } : { 'core.filemode': 'true' };
export const isInitValue = (key: string, now: readonly GitConfigValue[] | undefined): boolean => now?.length === 1 && now[0] === INIT_VALUES[key];

/**
 * Khoá làm git chạy chương trình, đổi gốc cây, nạp file cấu hình khác, đổi nơi push / fetch (agent trỏ `origin` sang
 * máy lạ thì push và bước kiểm sau push cùng tới máy đó, review #232) hay tắt bảo vệ (ký commit, kiểm chứng chỉ TLS).
 * So trên khoá viết thường (git không phân biệt hoa thường ở section / tên khoá).
 */
const RISKY_KEYS: readonly RegExp[] = [
  /^filter\..+\.(clean|smudge|process)$/,
  /^diff\.external$/,
  /^diff\..+\.(textconv|command)$/,
  /^merge\..+\.driver$/,
  /^core\.(fsmonitor|hookspath|sshcommand|gitproxy|askpass|editor|pager|worktree|alternaterefscommand|bare)$/,
  /^commit\.gpgsign$/,
  /^tag\.gpgsign$/,
  /^http\.(.+\.)?(sslverify|proxy|sslcainfo|sslcapath|sslbackend|extraheader)$/,
  // Ghi cookie ra file ngoài sandbox (review Duet #232).
  /^http\.(.+\.)?(savecookies|cookiefile)$/,
  /^sequence\.editor$/,
  /^pager\./,
  /^gpg\.(.+\.)?program$/,
  /^gpg\.ssh\.defaultkeycommand$/,
  /^credential\.(.+\.)?helper$/,
  /^include\.path$/,
  /^includeif\..+\.path$/,
  /^remote\..+\.(url|pushurl|uploadpack|receivepack|vcs|proxy)$/,
  /^url\..+\.(insteadof|pushinsteadof)$/,
  /^protocol\.(.+\.)?allow$/,
  /^submodule\..+\.(update|url)$/,
  /^ssh\.variant$/,
  /^lfs\.(customtransfer\..+\.path|extension\..+\.(clean|smudge)|standalonetransferagent)$/,
  // review #232: chạy chương trình khi fetch cục bộ / clone; cài hook sống sang session sau và các lần clone của dev.
  /^uploadpack\.packobjectshook$/,
  /^init\.templatedir$/,
  // ghi vết của git ra file / socket bất kỳ (lộ lệnh và đối số).
  /^trace2\.(normal|perf|event)target$/,
  // hook khai báo bằng config (git mới); `core.hooksPath` rỗng không tắt được loại này.
  /^hook\..+\.command$/,
  // alias sống trong config dùng chung: session sau gọi `git ap` = `apply --unsafe-paths` (ghi file ra ngoài worktree), hay
  // alias `!…` chạy lệnh shell (review #239).
  /^alias\./,
  ...CONVERSION_KEYS,
];

export const isRiskyConfigKey = (key: string): boolean => RISKY_KEYS.some((re) => re.test(key.toLowerCase()));

/** Khoá trong `RISKY_KEYS` mà tự nó không làm git chạy chương trình nào: chuyển đổi file, nơi fetch / push của remote, kết nối. */
const INERT_KEYS: readonly RegExp[] = [
  ...CONVERSION_KEYS,
  /^core\.(worktree|bare)$/,
  /^(commit|tag)\.gpgsign$/,
  /^http\.(.+\.)?(sslverify|proxy|sslcainfo|sslcapath|sslbackend|extraheader)$/,
  /^remote\..+\.(url|pushurl|proxy)$/,
  /^submodule\..+\.url$/,
  /^ssh\.variant$/,
];

/** Đúng từng ký tự các giá trị `git lfs install` ghi (có hay không `--skip-smudge`). */
const LFS_INSTALL: Readonly<Record<string, readonly string[]>> = {
  'filter.lfs.clean': ['git-lfs clean -- %f'],
  'filter.lfs.smudge': ['git-lfs smudge -- %f', 'git-lfs smudge --skip -- %f'],
  'filter.lfs.process': ['git-lfs filter-process', 'git-lfs filter-process --skip'],
};

/** Đặt khoá `key` thành `values` có thể làm git chạy một lệnh lạ không. */
export function mayRunCommand(key: string, values: readonly GitConfigValue[]): boolean {
  if (INERT_KEYS.some((re) => re.test(key.toLowerCase()))) return false;
  const [value] = values;
  return !(values.length === 1 && typeof value === 'string' && LFS_INSTALL[key]?.includes(value));
}
