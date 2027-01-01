// Quy tắc hiển thị tab Bảo mật của project (T-12-30), thuần.
import type { AppSettings, ProjectConfigOutput, ProjectSettingsV2 } from '@aidev/contracts';
import { ROLES_FILE } from './roles-model.ts';

export type ProjectReadScope = ProjectSettingsV2['readScope'];
type AppReadScope = AppSettings['security']['readScope'];

/** Số thư mục `readAllow` tối đa (`ProjectSettingsV2Schema`). */
export const READ_ALLOW_MAX = 50;

/** Giá trị này có nghĩa là không giới hạn không; `null` = theo app, chưa biết giá trị của app → coi là có. */
export function isUnrestricted(value: ProjectReadScope, app: AppReadScope | undefined): boolean {
  return (value ?? app ?? 'unrestricted') === 'unrestricted';
}

/** Cùng thư mục trên Windows: không phân biệt hoa thường, kiểu dấu `\` / `/` và dấu ở cuối. */
export function sameFolder(a: string, b: string): boolean {
  const key = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return key(a) === key(b);
}

export const GUARDS_FILE = '.aidev/guards.yaml';
export const POLICY_FILE = '.aidev/policy.yaml';
export const PROJECT_FILE = '.aidev/project.yaml';
export const CHECKS_FILE = '.aidev/checks.yaml';
/** Mọi file cấu hình của nhóm mà app đọc trong `.aidev/`. */
export const CONFIG_FILES = [PROJECT_FILE, CHECKS_FILE, GUARDS_FILE, POLICY_FILE, ROLES_FILE] as const;

/** File `.aidev/` có trong commit cấu hình hoặc working tree không, và có thay đổi chưa commit không (AC-12-13). */
export function fileState(files: ProjectConfigOutput['files'], path: string): 'absent' | 'committed' | 'uncommitted' {
  const f = files.find((x) => x.path === path);
  return f === undefined ? 'absent' : f.uncommitted ? 'uncommitted' : 'committed';
}
