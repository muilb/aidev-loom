/**
 * Lệnh git có thể ghi ra ngoài worktree theo đường không thấy trên dòng lệnh (review #239):
 *  - `git apply --unsafe-paths` (cả dạng viết tắt git nhận: `--uns`, `--unsafe`…): đích ghi nằm trong file patch.
 *  - Alias đặt qua `-c alias.*` / `--config-env alias.*=…`, hoặc ghi vào config bằng `git config alias.* …` (còn lại
 *    cho các lệnh sau, kể cả session sau): `git ap p.diff` chạy `apply --unsafe-paths` mà bộ dò chỉ thấy `ap`.
 *    `include.*` / `includeIf.*` cũng vậy (kéo config — có alias — từ file khác).
 * Đối số được so sau khi mở biến và brace expansion; đối số không mở tĩnh được (`$(…)`, `${X:-…}`, biến lạ, PowerShell
 * `@splat`) ở chỗ có thể là cờ / khoá → không phân tích được. Biến môi trường `GIT_CONFIG_*` do `targets.ts` chặn.
 * Alias đã có sẵn trong config trước khi session chạy (do người dùng đặt) không nằm trong phạm vi lớp này.
 */
import { hasGlob } from './words.ts';

/** `GIT_CONFIG_COUNT` / `_KEY_n` / `_VALUE_n`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_GLOBAL`…: đặt alias / include cho git. */
export const GIT_CONFIG_ENV = /^GIT_CONFIG(_|$)/i;
/** PowerShell `Set-Item env:GIT_CONFIG_COUNT 1`, `New-Item -Path Env:\\GIT_CONFIG_KEY_0`… (`$env:X = …` đi qua phép gán). */
export const PS_GIT_CONFIG_ENV = /env:[\\/]?GIT_CONFIG/i;

/** Giá trị đã mở của một đối số; `null` = không tĩnh. */
export type ExpandArg = (a: string) => readonly string[] | null;

const UNSAFE = '--unsafe-paths';
/** Tiền tố git nhận như `--unsafe-paths` (`--un` còn trùng `--unidiff-zero`, git báo lỗi). */
const UNSAFE_PREFIXES = Array.from({ length: UNSAFE.length - 4 }, (_, k) => UNSAFE.slice(0, k + 5));
/** Khoá config đổi nghĩa lệnh git: alias, và include (kéo config khác vào). */
const RISKY_KEY = /^(alias|include|includeif)(\.|$)/i;
/** Cờ chung của git nhận giá trị ở từ kế (trước lệnh con). */
const GLOBAL_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--list-cmds']);
const CONFIG_VALUE = new Set(['--file', '-f', '--blob', '--type', '--default', '--comment', '--value', '--url']);
const CONFIG_READ = /^(-l|--list|--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool)$/;
const CONFIG_SUB = /^(set|unset|get|get-all|get-regexp|get-urlmatch|get-color|get-colorbool|list|edit|rename-section|remove-section|replace-all|add)$/;

/** Glob khớp được một trong các chuỗi (shell mở glob theo tên file có sẵn, agent tạo được file tên `--unsafe-paths`). */
function globMatches(pattern: string, candidates: readonly string[]): boolean {
  const re = new RegExp(
    `^${pattern.replace(/\[[^\]]+\]|[*?]|[.+^${}()|\\]/g, (m) => (m === '*' ? '.*' : m === '?' ? '.' : m.startsWith('[') ? m.replace(/^\[!/, '[^') : `\\${m}`))}$`,
    's',
  );
  return candidates.some((c) => re.test(c));
}

const isUnsafe = (v: string): boolean => (hasGlob(v) ? globMatches(v, UNSAFE_PREFIXES) : UNSAFE_PREFIXES.includes(v));
const riskyKey = (v: string): boolean => RISKY_KEY.test(v) || (hasGlob(v) && /^[a-z*?[]/i.test(v));

/** Khoá trong `-c KEY=VAL` / `--config-env=KEY=ENV`. */
function configKeyRisk(word: string, expand: ExpandArg): string | null {
  const vs = expand(word);
  if (vs === null) return 'git -c với khoá không tĩnh';
  return vs.some((v) => riskyKey(v.split('=')[0] ?? '')) ? `git -c đặt ${word.split('=')[0]} (alias / include đổi nghĩa lệnh git)` : null;
}

/** Cờ chung trước lệnh con; trả chỉ số lệnh con (-1 nếu không có) hoặc lý do không phân tích được. */
function globals(args: readonly string[], expand: ExpandArg): { sub: number } | { risk: string } {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const vs = expand(a);
    if (vs === null || vs.length !== 1) return { risk: `git: đối số không tĩnh trước lệnh con (${a})` };
    const v = vs[0] ?? '';
    if (v === '-c' || v === '--config-env') {
      const r = configKeyRisk(args[++i] ?? '', expand);
      if (r) return { risk: r };
    } else if (/^-c./.test(v) || v.startsWith('--config-env=')) {
      const r = configKeyRisk(v.replace(/^(-c|--config-env=)/, ''), expand);
      if (r) return { risk: r };
    } else if (GLOBAL_VALUE.has(v)) i++;
    else if (!v.startsWith('-')) return hasGlob(v) ? { risk: `git: lệnh con là glob (${a})` } : { sub: i };
  }
  return { sub: -1 };
}

/**
 * `git config`: khoá là alias / include → không phân tích được, khoá không tĩnh cũng vậy. Với `rename-section` tên mới
 * cũng là khoá (`--rename-section x alias`). Giá trị không xét (trừ từ kế khoá đúng bằng `alias…`: chặn thừa, hiếm).
 */
function configRisk(rest: readonly string[], expand: ExpandArg): string | null {
  const pos: (readonly string[] | null)[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    if (CONFIG_VALUE.has(a)) i++;
    else if (!a.startsWith('-')) pos.push(expand(a));
  }
  const first = pos[0];
  const subWord = first?.length === 1 && CONFIG_SUB.test(first[0] ?? '') ? (first[0] ?? '') : null;
  const [key, next] = subWord ? pos.slice(1, 3) : pos.slice(0, 2);
  // Chỉ đọc (`--get alias.co`, `git config get …`, `--list`): không ghi khoá nào.
  if (rest.some((a) => CONFIG_READ.test(a)) || /^(get|list)/.test(subWord ?? '')) return null;
  const rename = subWord === 'rename-section' || rest.includes('--rename-section');
  if (key === null || (rename && next === null)) return 'git config với khoá không tĩnh';
  if (key?.some(riskyKey) || next?.some((v) => RISKY_KEY.test(v))) return 'git config ghi alias / include (đổi nghĩa lệnh git, còn lại cho lệnh sau)';
  return null;
}

/** Lý do không phân tích được của một lệnh git (đối số sau tên `git`), hoặc `null`. */
export function gitRisk(args: readonly string[], expand: ExpandArg): string | null {
  const g = globals(args, expand);
  if ('risk' in g) return g.risk;
  if (g.sub < 0) return null;
  const sub = expand(args[g.sub] ?? '')?.[0] ?? '';
  const rest = args.slice(g.sub + 1);
  if (sub === 'config') return configRisk(rest, expand);
  if (sub !== 'apply') return null;
  for (const a of rest) {
    const vs = expand(a);
    if (vs === null) return `git apply với đối số không tĩnh (${a})`;
    if (vs.some(isUnsafe)) return 'git apply --unsafe-paths ghi theo đường dẫn trong file patch';
  }
  return null;
}
