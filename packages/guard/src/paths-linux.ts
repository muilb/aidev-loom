/**
 * Luật đường dẫn của Linux (`PathRules`, AC-06-61, INV-13).
 *
 * Trả đường dẫn thật mà hệ điều hành sẽ mở. Không xác định được đúng một file → lỗi, nơi gọi chặn. Tên phân biệt hoa thường.
 */
import nodePath from 'node:path';
import type { CanonResult, GlobBase, PathEnv, PathRules } from './path-rules.ts';

const posix = nodePath.posix;
/** Trần số liên kết của nhân Linux (`ELOOP`). */
const MAX_LINKS = 40;
/** Mục riêng của từng tiến trình: engine không xác định được file mà agent sẽ mở. */
const PROC_ENTRY = /^(self|thread-self|\d+)$/;

type Failed = { reason: string };
const PROC: Failed = { reason: 'đường dẫn theo tiến trình' };

const split = (p: string): string[] => p.split('/').filter((s) => s !== '' && s !== '.');
const abs = (segs: readonly string[]): string => `/${segs.join('/')}`;
const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException | null)?.code ?? 'lỗi lạ';

/** Gộp `..` theo chữ. */
function collapse(segs: readonly string[]): string[] {
  const out: string[] = [];
  for (const s of segs) {
    if (s === '..') out.pop();
    else out.push(s);
  }
  return out;
}

/** Tính từng đoạn. Đoạn chưa tồn tại giữ nguyên tên (Write tạo mới, `mkdir -p a && cd a`). */
function walk(segs: readonly string[], readLink: (p: string) => string | null): { segs: string[]; exists: boolean } | Failed {
  const todo = [...segs];
  const at: string[] = [];
  let links = 0;
  let exists = true;
  for (let s = todo.shift(); s !== undefined; s = todo.shift()) {
    if (s === '..') {
      at.pop();
      continue;
    }
    at.push(s);
    if (at[0] === 'proc' && PROC_ENTRY.test(at[1] ?? '')) return PROC;
    let target: string | null;
    try {
      target = readLink(abs(at));
    } catch (err) {
      if (codeOf(err) !== 'ENOENT') return { reason: `không đọc được ${abs(at)} (${codeOf(err)})` };
      exists = false;
      continue;
    }
    if (target === null) continue;
    if (++links > MAX_LINKS) return { reason: 'quá nhiều liên kết' };
    if (target.includes('\uFFFD')) return { reason: 'đích của liên kết không phải UTF-8' };
    if (target.startsWith('/')) at.length = 0;
    else at.pop();
    todo.unshift(...split(target));
  }
  return at.length === 1 && at[0] === 'proc' ? PROC : { segs: at, exists };
}

/** Không chắc là vắng thì coi như có. */
function present(p: string, readLink: (p: string) => string | null): boolean {
  try {
    readLink(p);
    return true;
  } catch (err) {
    return codeOf(err) !== 'ENOENT';
  }
}

function toAbsolute(raw: string, env: PathEnv, readLink: (p: string) => string | null): string | Failed {
  if (raw.length === 0) return { reason: 'đường dẫn rỗng' };
  if (/\p{Cc}/u.test(raw)) return { reason: 'đường dẫn có ký tự điều khiển' };
  if (!env.cwd.startsWith('/') || !env.home.startsWith('/')) return { reason: 'thư mục làm việc hoặc home không tuyệt đối' };
  if (raw.startsWith('/')) return raw;
  if (!raw.startsWith('~')) return `${env.cwd}/${raw}`;
  if (raw !== '~' && !raw.startsWith('~/')) return { reason: '`~user` không hỗ trợ' };
  if (present(`${env.cwd}/~`, readLink)) return { reason: 'thư mục làm việc có mục tên `~`' };
  return env.home + raw.slice(1);
}

function canonicalize(raw: string, env: PathEnv): CanonResult {
  const readLink = env.readLink;
  if (!readLink) return { ok: false, reason: 'thiếu cách đọc liên kết' };
  const p = toAbsolute(raw, env, readLink);
  if (typeof p !== 'string') return { ok: false, ...p };
  const segs = split(p);
  const real = walk(segs, readLink);
  if ('reason' in real) return { ok: false, ...real };
  const path = abs(real.segs);
  if (segs.includes('..')) {
    const other = walk(collapse(segs), readLink);
    if ('reason' in other) return { ok: false, ...other };
    if (abs(other.segs) !== path) return { ok: false, reason: 'không xác định được đúng một file' };
  }
  return { ok: true, path, key: path, exists: real.exists, notes: [] };
}

const key = (p: string): string => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);

function isWithin(child: string, parent: string): boolean {
  const p = key(parent);
  return key(child) === p || child.startsWith(p === '/' ? p : `${p}/`);
}

/** Ký tự mở đầu một mẫu, gồm `\` (thoát ký tự) và `@(` `+(` `!(` (extglob). */
const GLOB = /[*?[\]{}\\]|[@+!]\(/;
/** Phần mẫu không giữ nguyên gốc duyệt. */
const ESCAPES = /(^|[/{,(|])\.\.($|[/},)|])|[{,(|]\//;

function globBase(pattern: string): GlobBase {
  const segs = pattern.split('/');
  const i = segs.findIndex((s) => GLOB.test(s));
  if (i < 0) return { base: pattern, hasGlob: false };
  const base = i === 0 ? '.' : segs.slice(0, i).join('/') || '/';
  const rest = segs.slice(i).join('/').replaceAll('\\', '');
  return ESCAPES.test(rest) ? { base, hasGlob: true, unsafe: 'không xác định được gốc duyệt' } : { base, hasGlob: true };
}

export const linuxPaths: PathRules = {
  key,
  isWithin,
  basename: (p) => posix.basename(p),
  join: (...p) => posix.join(...p),
  steps: (a, b) => split(posix.relative(a, b)),
  canonicalize,
  globBase,
  ruleSegments: (p) => (p.startsWith('/') ? split(p) : null),
};
