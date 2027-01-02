/**
 * Luật đường dẫn của Windows (`PathRules`; mang từ spike S2): chuẩn hoá đường dẫn trước khi so với worktree / danh sách nhạy cảm (02 §7.3).
 *
 * Hai tầng:
 *  - `lexicalWin`: thuần, không chạm đĩa. Bỏ tiền tố `\\?\` `\\.\`, đổi `/c/...` (Git Bash), `~`, `/` → `\`,
 *    resolve tương đối theo cwd, gộp `..` theo kiểu Win32 (Windows gộp `..` theo chữ TRƯỚC khi chạm file system,
 *    khác POSIX), bỏ dấu `.`/khoảng trắng cuối mỗi đoạn (Win32 bỏ chúng), tách ADS `file:stream`, ánh xạ share quản
 *    trị loopback `\\localhost\c$\` → `C:\`. Mơ hồ hoặc lạ (device path, drive-relative khác ổ, tên thiết bị) → lỗi.
 *  - `canonicalize`: lexical + `realpath.native` của tiền tố dài nhất còn tồn tại (junction, symlink, tên 8.3, hoa
 *    thường, ổ subst/mapped), rồi nối phần đuôi chưa tồn tại (Write tạo file mới).
 * So sánh luôn qua `pathKey` (chữ thường, `\`). `realpath` được tiêm vào để test thuần được.
 */
import nodePath from 'node:path';
import type { CanonResult, GlobBase, PathEnv, PathRules } from './path-rules.ts';

export type { CanonResult, PathEnv } from './path-rules.ts';

const win = nodePath.win32;

export type LexResult = { ok: true; path: string; stream?: string; notes: string[] } | { ok: false; reason: string };

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0--1.ipv6-literal.net', '.', '?']);

/** Khoá so sánh: chữ thường, `\`, không có `\` cuối (trừ gốc ổ `c:\`). */
export function pathKey(p: string): string {
  let k = p.replace(/\//g, '\\').toLowerCase();
  if (k.length > 3 && k.endsWith('\\')) k = k.slice(0, -1);
  return k;
}

/** `child` nằm trong (hoặc bằng) `parent` — so theo khoá, ranh giới là `\`. */
export function isWithin(child: string, parent: string): boolean {
  const c = pathKey(child);
  const p = pathKey(parent);
  if (c === p) return true;
  return c.startsWith(p.endsWith('\\') ? p : p + '\\');
}

function isLoopbackHost(host: string, computerName?: string): boolean {
  const h = host.toLowerCase();
  if (LOOPBACK_HOSTS.has(h) || /^127\.\d+\.\d+\.\d+$/.test(h)) return true;
  return !!computerName && h === computerName.toLowerCase();
}

/** Bỏ tiền tố namespace Win32. Trả `null` khi là device path không ánh xạ được về file. */
function stripNamespace(p: string, notes: string[]): string | null {
  const m = /^[\\/]{2}([?.])[\\/](.*)$/s.exec(p);
  if (!m) return p;
  const rest = m[2] ?? '';
  notes.push(`bỏ tiền tố \\\\${m[1]}\\`);
  if (/^unc[\\/]/i.test(rest)) return '\\\\' + rest.slice(4);
  if (/^[a-z]:([\\/]|$)/i.test(rest)) return rest;
  return null; // \\?\GLOBALROOT, \\?\Volume{…}, \\.\pipe\, \\.\PhysicalDrive0, \\.\nul …
}

/** `/c/x` hoặc `/cygdrive/c/x` (Git Bash / MSYS) → `C:\x`. */
function fromMsys(p: string, notes: string[]): string {
  const m = /^\/(?:cygdrive\/)?([a-z])(\/.*)?$/is.exec(p);
  if (!m) return p;
  notes.push('đường dẫn kiểu Git Bash');
  return `${(m[1] ?? '').toUpperCase()}:${(m[2] ?? '/').replace(/\//g, '\\')}`;
}

function expandHome(p: string, home: string): string | null {
  if (p === '~') return home;
  if (p.startsWith('~/') || p.startsWith('~\\')) return home + '\\' + p.slice(2);
  if (p.startsWith('~')) return null; // ~user: không hỗ trợ
  return p;
}

/** Win32 bỏ dấu `.` và khoảng trắng cuối mỗi đoạn (`id_rsa.` → `id_rsa`). `\\?\` thì không — ta luôn bỏ (rộng hơn = an toàn hơn khi so deny). */
function trimSegment(s: string): string {
  if (s === '.' || s === '..') return s;
  return s.replace(/[. ]+$/, '');
}

interface Split {
  root: string;
  segs: string[];
}

/** Tách gốc (`C:\` hoặc `\\server\share\`) và các đoạn của một đường dẫn tuyệt đối đã resolve. */
function splitRoot(abs: string): Split | null {
  const unc = /^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/s.exec(abs);
  if (unc) return { root: `\\\\${unc[1]}\\${unc[2]}\\`, segs: (unc[3] ?? '').split('\\').filter(Boolean) };
  const drv = /^([a-z]):\\(.*)$/is.exec(abs);
  if (drv) return { root: `${(drv[1] ?? '').toUpperCase()}:\\`, segs: (drv[2] ?? '').split('\\').filter(Boolean) };
  return null;
}

/** `\\localhost\c$\x` → `C:\x`. Share loopback khác (không phải `X$`) → null (không ánh xạ được, fail-closed). */
function mapLoopbackUnc(sp: Split, computerName: string | undefined, notes: string[]): Split | null {
  const m = /^\\\\([^\\]+)\\([^\\]+)\\$/.exec(sp.root);
  if (!m || !isLoopbackHost(m[1] ?? '', computerName)) return sp;
  const share = /^([a-z])\$$/i.exec(m[2] ?? '');
  if (!share) return null;
  notes.push('UNC loopback → ổ đĩa');
  return { root: `${(share[1] ?? '').toUpperCase()}:\\`, segs: sp.segs };
}

/** Tách ADS ở đoạn cuối; `:` ở đoạn giữa → lỗi. */
function splitStream(segs: string[]): { segs: string[]; stream?: string } | null {
  const out = [...segs];
  for (let i = 0; i < out.length; i++) {
    const s = out[i] ?? '';
    const c = s.indexOf(':');
    if (c < 0) continue;
    if (i !== out.length - 1) return null;
    out[i] = s.slice(0, c);
    return { segs: out, stream: s.slice(c + 1) };
  }
  return { segs: out };
}

/** Phần mở đầu: bỏ namespace, Git Bash, `~`, `/`→`\`, drive-relative. Trả đường dẫn tuyệt đối hoặc lý do lỗi. */
function toAbsolute(raw: string, env: PathEnv, notes: string[]): string | { reason: string } {
  if (raw.length === 0) return { reason: 'đường dẫn rỗng' };
  if (/\p{Cc}/u.test(raw)) return { reason: 'đường dẫn có ký tự điều khiển' };
  const ns = stripNamespace(raw, notes);
  if (ns === null) return { reason: 'device path (\\\\?\\ / \\\\.\\ không trỏ tới ổ đĩa)' };
  const home = expandHome(ns, env.home);
  if (home === null) return { reason: '`~user` không hỗ trợ' };
  const p = fromMsys(home, notes).replace(/\//g, '\\');
  const dr = /^([a-z]):(?!\\)(.*)$/is.exec(p);
  if (dr) {
    const cwdDrive = env.cwd.slice(0, 1).toUpperCase();
    if ((dr[1] ?? '').toUpperCase() !== cwdDrive) return { reason: 'drive-relative trên ổ khác cwd (mơ hồ)' };
    notes.push('drive-relative');
    return win.resolve(env.cwd, dr[2] ?? '');
  }
  return win.resolve(env.cwd, p);
}

/** Chuẩn hoá theo chữ (không chạm đĩa). */
export function lexicalWin(raw: string, env: PathEnv): LexResult {
  const notes: string[] = [];
  const abs = toAbsolute(raw, env, notes);
  if (typeof abs !== 'string') return { ok: false, reason: abs.reason };
  let sp = splitRoot(abs);
  if (!sp) return { ok: false, reason: `không nhận dạng được gốc: ${abs}` };
  sp = mapLoopbackUnc(sp, env.computerName, notes);
  if (!sp) return { ok: false, reason: 'share loopback không phải ổ quản trị (X$)' };
  const st = splitStream(sp.segs);
  if (!st) return { ok: false, reason: 'dấu `:` trong đoạn thư mục' };
  const segs: string[] = [];
  for (const s0 of st.segs) {
    const s = trimSegment(s0);
    if (s !== s0) notes.push('bỏ `.`/khoảng trắng cuối đoạn');
    if (s === '' || s === '.') continue;
    if (s === '..') {
      segs.pop();
      continue;
    }
    if (RESERVED.test(s)) return { ok: false, reason: `tên thiết bị dành riêng: ${s}` };
    segs.push(s);
  }
  if (st.stream !== undefined) notes.push(`ADS: ${st.stream}`);
  const path = sp.root + segs.join('\\');
  return st.stream !== undefined ? { ok: true, path, stream: st.stream, notes } : { ok: true, path, notes };
}

/** realpath của tiền tố dài nhất còn tồn tại + phần đuôi. */
function realpathLongestPrefix(p: string, env: PathEnv, notes: string[]): { path: string; exists: boolean } {
  const sp = splitRoot(p);
  if (!sp) return { path: p, exists: false };
  const tail: string[] = [];
  const segs = [...sp.segs];
  for (;;) {
    const cur = sp.root + segs.join('\\');
    try {
      const real = env.realpath(cur);
      if (tail.length) notes.push(`chưa tồn tại: ${tail.length} đoạn cuối`);
      return { path: tail.length ? win.join(real, ...tail) : real, exists: tail.length === 0 };
    } catch {
      if (segs.length === 0) return { path: p, exists: false };
      tail.unshift(segs.pop() ?? '');
    }
  }
}

/** Chuẩn hoá đầy đủ: lexical → realpath → lexical lại (realpath có thể trả `\\?\…` hoặc UNC). */
export function canonicalize(raw: string, env: PathEnv): CanonResult {
  const lex = lexicalWin(raw, env);
  if (!lex.ok) return lex;
  const notes = [...lex.notes];
  const real = realpathLongestPrefix(lex.path, env, notes);
  const again = lexicalWin(real.path, env);
  if (!again.ok) return { ok: false, reason: `sau realpath: ${again.reason}` };
  notes.push(...again.notes);
  const base = { ok: true as const, path: again.path, key: pathKey(again.path), exists: real.exists, notes };
  return lex.stream !== undefined ? { ...base, stream: lex.stream } : base;
}

const GLOB_CHARS = /[*?[\]{}]/;

/**
 * Phần tĩnh (trước ký tự glob đầu tiên) của pattern Glob/Grep. `**` hay `..` sau ký tự glob → `unsafe`
 * (không xác định được gốc duyệt).
 */
export function globBase(pattern: string): GlobBase {
  const segs = pattern.replace(/\\/g, '/').split('/');
  const i = segs.findIndex((s) => GLOB_CHARS.test(s));
  if (i < 0) return { base: pattern, hasGlob: false };
  const fixed = segs.slice(0, i);
  const drv = /^([a-z]:)/i.exec(segs[i] ?? '');
  let base: string;
  if (i === 0 && drv) base = drv[1] + '.'; // `D:*` — drive-relative
  else if (fixed.length === 0) base = '.';
  else {
    base = fixed.join('/') || '/';
    if (/^[a-z]:$/i.test(base)) base += '/';
  }
  if (segs.slice(i).some((s) => s === '..')) return { base, hasGlob: true, unsafe: '`..` sau ký tự glob' };
  return { base, hasGlob: true };
}

/** `C:\a\b` → `c`, `a`, `b`; UNC / tương đối → null. `/a/b` là gốc ổ hiện tại, viết thẳng. */
function ruleSegments(p: string): string[] | null {
  const segs = (s: string): string[] => s.split(/[\\/]+/).filter(Boolean);
  const drive = /^([A-Za-z]):[\\/]/.exec(p);
  if (drive) return [(drive[1] ?? '').toLowerCase(), ...segs(p.slice(3))];
  return /^[\\/]{2}/.test(p) || !/^[\\/]/.test(p) ? null : segs(p);
}

export const windowsPaths: PathRules = {
  key: pathKey, isWithin, canonicalize, globBase, ruleSegments,
  basename: (p) => win.basename(p), join: (...p) => win.join(...p),
  steps: (a, b) => win.relative(a, b).split(/[\\/]+/).filter(Boolean),
};
