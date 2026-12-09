// Env của process con: allowlist (02 §5, 02 §6.3), không phải loại trừ. Spike S6 — ADR-006.

/**
 * Allowlist cơ bản. 02 §5 chỉ liệt kê PATH, HOME/USERPROFILE, LANG, TEMP/TMP; phần còn lại là biến hệ thống
 * Windows không chứa secret mà công cụ thường cần (SystemRoot, PATHEXT, APPDATA…) — xem "Đề xuất đổi spec" S6.
 */
export const BASE_ENV_ALLOWLIST: readonly string[] = [
  'PATH',
  'PATHEXT',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'LANG',
  'TEMP',
  'TMP',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'ComSpec',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramW6432',
  'CommonProgramFiles',
  'CommonProgramFiles(x86)',
  'CommonProgramW6432',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
];

/**
 * Luôn đặt cho process con:
 * - `NoDefaultCurrentDirectoryInExePath=1`: cmd.exe (và mọi process gọi `NeedCurrentDirectoryForExePathW`)
 *   không tìm lệnh trong thư mục hiện tại (01 §6.3).
 * - `GIT_CONFIG_COUNT/KEY/VALUE`: git trong process agent / check không tự gc giữa lúc engine ghi (02 §14.1).
 * - `GIT_TERMINAL_PROMPT=0`: không bao giờ chờ nhập mật khẩu.
 */
export const FORCED_ENV: Readonly<Record<string, string>> = {
  NoDefaultCurrentDirectoryInExePath: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'gc.auto',
  GIT_CONFIG_VALUE_0: '0',
  GIT_CONFIG_KEY_1: 'maintenance.auto',
  GIT_CONFIG_VALUE_1: 'false',
};

export interface ChildEnvOptions {
  passEnv?: readonly string[] | undefined;
  setEnv?: Readonly<Record<string, string>> | undefined;
  neverPassEnv?: readonly string[] | undefined;
}

/** Tra biến không phân biệt hoa thường (Windows: `Path` và `PATH` là một). */
export function getEnvCI(env: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  const exact = env[name];
  if (exact !== undefined) return exact;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(env)) if (k.toLowerCase() === lower && v !== undefined) return v;
  return undefined;
}

/**
 * Dựng env cho process con từ env của engine. Tên biến so không phân biệt hoa thường; mỗi biến xuất hiện
 * đúng một lần với tên chuẩn của allowlist / `passEnv` (tránh `Path` + `PATH` cùng lúc).
 */
export function buildChildEnv(
  parent: Readonly<Record<string, string | undefined>>,
  opts: ChildEnvOptions = {},
): Record<string, string> {
  const never = new Set((opts.neverPassEnv ?? []).map((n) => n.toLowerCase()));
  const out = new Map<string, [string, string]>();
  const put = (name: string, value: string | undefined): void => {
    if (value === undefined || never.has(name.toLowerCase())) return;
    out.set(name.toLowerCase(), [name, value]);
  };
  for (const name of [...BASE_ENV_ALLOWLIST, ...(opts.passEnv ?? [])]) put(name, getEnvCI(parent, name));
  for (const [k, v] of Object.entries(opts.setEnv ?? {})) put(k, v);
  for (const [k, v] of Object.entries(FORCED_ENV)) out.set(k.toLowerCase(), [k, v]);
  return Object.fromEntries(out.values());
}
