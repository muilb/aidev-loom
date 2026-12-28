// Tên branch hợp lệ theo `git check-ref-format --branch` (review #261). Tên base đi vào ref (`refs/remotes/origin/<b>`,
// `refs/heads/<b>`): tên như `main~1`, `main^`, `main@{1}` không phải tên branch mà là biểu thức git, đọc ra commit
// khác (commit cha có thể chưa có ràng buộc nhóm) → không bao giờ nhận làm base. Hàm thuần, không gọi git.

/** `~ ^ : ? * [ \` (git-check-ref-format quy tắc 4, 5, 10); ký tự điều khiển / khoảng trắng kiểm riêng (`hasBadCode`). */
const BAD_CHAR = /[~^:?*[\\]/;

/** Ký tự điều khiển ASCII (0–31, 127) và khoảng trắng (git-check-ref-format quy tắc 4). */
function hasBadCode(name: string): boolean {
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f) return true;
  }
  return false;
}

/** Tên `<b>` của `refs/heads/<b>` hợp lệ (cùng quy tắc `git check-ref-format --branch`). */
export function isBranchName(name: string): boolean {
  // `@` một mình: git nhận làm tên branch nhưng trong cú pháp revision `@` là `HEAD` → từ chối (chặt hơn git).
  if (name === '' || name === '@' || name === 'HEAD' || name.startsWith('-')) return false;
  if (hasBadCode(name) || BAD_CHAR.test(name) || name.includes('..') || name.includes('@{')) return false;
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.includes('//')) return false;
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'));
}

/** Lỗi tên base không hợp lệ (đọc cấu hình từ chối luôn, không đọc ref; nơi gọi coi như không đọc được bản nhóm). */
export class InvalidBranchNameError extends Error {
  readonly branch: string;
  constructor(branch: string) {
    super(`Tên branch base không hợp lệ: ${JSON.stringify(branch.slice(0, 100))}`);
    this.name = 'InvalidBranchNameError';
    this.branch = branch;
  }
}

export function assertBranchName(name: string): void {
  if (!isBranchName(name)) throw new InvalidBranchNameError(name);
}
