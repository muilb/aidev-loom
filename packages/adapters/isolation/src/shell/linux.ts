/**
 * Phần riêng của Linux khi dò lệnh shell (AC-06-61): tên biến và `~` theo cách của bash. Không chắc → không phân tích được.
 */
import type { Dialect } from './lex.ts';

const REF = /\$\{?(?:env:)?([A-Za-z_]\w*)/gi;
const ASSIGNED = /(?<![\w$-])([A-Za-z_]\w*)\+?=|\bfor\s+([A-Za-z_]\w*)/g;
/** Chỗ dùng thư mục home. */
const USES_HOME = /(^|[\s=:;&|(])~|\b(cd|pushd)\s*($|[;&|)\n])/;

const names = (cmd: string, re: RegExp): Set<string> => new Set([...cmd.matchAll(re)].map((m) => m[1] ?? m[2] ?? ''));

/** Các lý do không phân tích được. `vars`: biến môi trường biết trước, khoá chữ hoa. */
export function linuxRisks(command: string, vars: Readonly<Record<string, string>>): string[] {
  const cmd = command.replace(/['"\\]/g, '');
  const assigned = names(cmd, ASSIGNED);
  const refs = names(cmd, REF);
  const seen = new Map<string, string>();
  for (const n of [...assigned, ...refs]) {
    const key = n.toUpperCase();
    const other = seen.get(key) ?? (key in vars && !assigned.has(n) ? key : n);
    if (other !== n) return [`\`${n}\` và \`${other}\` là hai biến khác nhau`];
    seen.set(key, n);
  }
  return assigned.has('HOME') && USES_HOME.test(cmd) ? ['đổi HOME trong lệnh có dùng `~`'] : [];
}

/** Có `..` sau đoạn glob: không xác định được đường dẫn. */
export const dotsAfterGlob = (p: string, base: string): boolean => p.slice(base === '.' ? 0 : base.length).split('/').includes('..');

/** Dấu ngăn thư mục theo từng shell. */
export const linuxSlashes = (p: string, dialect: Dialect): string => (dialect === 'bash' ? p : p.replaceAll('\\', '/'));
