/**
 * kernel/guard — chuỗi kiểm tra mỗi lần gọi tool (02 §7.3), dừng ở deny đầu tiên. Mang từ spike S2 (`chain.ts`):
 *   0. parse đầu vào tool (thiếu / sai kiểu → deny, fail-closed)
 *   1. tool profile (§7.1)
 *   2. danh sách nhạy cảm built-in
 *   3. readScope (worktree + readAllow) — và ghi chỉ trong worktree (§7.1), trừ `.git` ở gốc worktree
 * Bash / PowerShell: bước shell gọi port `ShellInspector` (T-06-25, AC-06-17, best-effort) rồi kiểm từng đường dẫn
 * qua bước 2–3; chưa nối port → luôn chặn (fail-closed). Guard script của người dùng (bước 4): `scripts.ts`.
 * Hàm thuần + `realpath` tiêm vào.
 */
import type { ProviderToolProfile } from '@aidev/contracts';
import type { PathEnv, PathRules } from './path-rules.ts';
import { windowsPaths } from './paths.ts';
import { containsSensitive, matchSensitive, sensitiveName, type SensitiveSet } from './sensitive.ts';
import type { ShellInspector } from './shell-port.ts';

export type ReadScope = 'worktree' | 'unrestricted';

export const PROFILE_TOOLS: Record<ProviderToolProfile, readonly string[]> = {
  'read-only': ['Read', 'Glob', 'Grep'],
  'workspace-write': ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash', 'PowerShell'],
  none: [],
};

export interface ChainConfig {
  profile: ProviderToolProfile;
  /** Worktree của session; chat (không worktree) = thư mục project (F06 R9b). */
  worktree: string;
  readScope: ReadScope;
  readAllow: readonly string[];
  sensitive: SensitiveSet;
  /** Lexer lệnh shell (adapter); vắng → Bash / PowerShell bị chặn. */
  shell?: ShellInspector;
  /** Khoá (đã chuẩn hoá) của thư mục plugin mà lượt đang dùng (T-06-27): chỉ đọc; vắng = không có. */
  pluginKey?: string;
  /** Lượt có tool `Skill` (tên skill do provider lọc). */
  skills?: boolean;
  /** Lượt có `outputSchema`: Claude Code trả kết quả qua tool nội bộ `StructuredOutput` (không chạm file, shell, mạng). */
  structuredOutput?: boolean;
}

export const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

export type Layer = 'parse' | 'profile' | 'sensitive' | 'readScope' | 'shell';
export type Verdict = { decision: 'allow'; paths: string[] } | { decision: 'deny'; layer: Layer; reason: string; path?: string };

const rulesOf = (env: PathEnv): PathRules => env.rules ?? windowsPaths;

type Access = 'read' | 'write' | 'list' | 'search';
interface Target {
  raw: string;
  access: Access;
  cwd?: string;
}

function str(input: unknown, key: string): string | undefined {
  const v = (input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : undefined)?.[key];
  return typeof v === 'string' ? v : undefined;
}

/** Mục tiêu đường dẫn của tool file. `null` = input sai. */
export function fileTargets(tool: string, input: unknown, cwd: string, rules: PathRules = windowsPaths): Target[] | null {
  switch (tool) {
    case 'Read': {
      const p = str(input, 'file_path');
      return p === undefined ? null : [{ raw: p, access: 'read' }];
    }
    case 'Write':
    case 'Edit': {
      const p = str(input, 'file_path');
      return p === undefined ? null : [{ raw: p, access: 'write' }];
    }
    case 'Glob': {
      const pat = str(input, 'pattern');
      if (pat === undefined) return null;
      const dir = str(input, 'path') ?? cwd;
      const gb = rules.globBase(pat);
      if (gb.unsafe) return [{ raw: '\u0000' + gb.unsafe, access: 'list' }];
      return [{ raw: dir, access: 'list' }, { raw: gb.base, access: 'list', cwd: dir }];
    }
    case 'Grep': {
      if (str(input, 'pattern') === undefined) return null;
      const g = str(input, 'glob');
      if (g && (/^([a-z]:|[\\/~])/i.test(g) || g.includes('..'))) return [{ raw: '\u0000glob tuyệt đối hoặc có `..`', access: 'search' }];
      return [{ raw: str(input, 'path') ?? cwd, access: 'search' }];
    }
    default:
      return [];
  }
}

function scopeRoots(cfg: ChainConfig, access: Access): readonly string[] {
  return access === 'write' ? [cfg.worktree] : [cfg.worktree, ...cfg.readAllow];
}

function canonOrRaw(p: string, env: PathEnv): string {
  const c = rulesOf(env).canonicalize(p, env);
  return c.ok ? c.path : p;
}

function canonKey(p: string, env: PathEnv): string {
  const c = rulesOf(env).canonicalize(p, env);
  return c.ok ? c.key : rulesOf(env).key(p);
}

/** Đọc trong thư mục plugin của lượt: được dù nằm trong `<AIDEV_HOME>`; tên nhạy cảm và mọi lần ghi vẫn qua bước 2, 3. */
function readsPlugin(key: string, access: Access, cfg: ChainConfig, rules: PathRules): boolean {
  return access !== 'write' && cfg.pluginKey !== undefined && rules.isWithin(key, cfg.pluginKey) && sensitiveName(rules.basename(key)) === null;
}

/** Bước 3: ghi chỉ trong worktree; đọc theo `readScope` (`worktree` = worktree + `readAllow`). */
function inScope(key: string, access: Access, cfg: ChainConfig, env: PathEnv): boolean {
  if (access !== 'write' && cfg.readScope === 'unrestricted') return true;
  return scopeRoots(cfg, access).some((r) => rulesOf(env).isWithin(key, canonOrRaw(r, env)));
}

/** Kiểm một đường dẫn qua bước 2 và 3. */
function checkTarget(t: Target, cfg: ChainConfig, env: PathEnv): Verdict {
  if (t.raw.startsWith('\u0000')) return { decision: 'deny', layer: 'parse', reason: t.raw.slice(1) };
  const rules = rulesOf(env);
  const c = rules.canonicalize(t.raw, t.cwd ? { ...env, cwd: canonOrRaw(t.cwd, env) } : env);
  if (!c.ok) return { decision: 'deny', layer: 'parse', reason: `đường dẫn không chuẩn hoá được (${c.reason}): ${t.raw}`, path: t.raw };
  if (readsPlugin(c.key, t.access, cfg, rules)) return { decision: 'allow', paths: [c.path] };
  const hit = matchSensitive(c.key, cfg.sensitive);
  if (hit) return { decision: 'deny', layer: 'sensitive', reason: `${c.path} thuộc danh sách nhạy cảm (${hit.label})`, path: c.path };
  // Liệt kê: ngoài worktree (`readAllow`, `unrestricted`) cũng không được trỏ vào thư mục chứa mục nhạy cảm.
  const listed = t.access === 'list' && inScope(c.key, t.access, cfg, env) && (cfg.readScope === 'unrestricted' || !rules.isWithin(c.key, canonOrRaw(cfg.worktree, env)));
  if (t.access === 'search' || listed) {
    const inner = containsSensitive(c.key, cfg.sensitive);
    if (inner) return { decision: 'deny', layer: 'sensitive', reason: `${c.path} chứa mục nhạy cảm (${inner.label}) — thu hẹp path`, path: c.path };
  }
  if (!inScope(c.key, t.access, cfg, env)) {
    const what = t.access === 'write' ? 'Ghi' : 'Đọc';
    return { decision: 'deny', layer: 'readScope', reason: `${what} ngoài phạm vi (${c.path}); chỉ được trong ${cfg.worktree}`, path: c.path };
  }
  // `.git` của worktree chỉ sang thư mục git của session: đổi nó là lệnh git chạy vào repo khác.
  if (t.access === 'write' && rules.isWithin(c.key, rules.join(canonKey(cfg.worktree, env), '.git'))) {
    return { decision: 'deny', layer: 'readScope', reason: `Không được sửa ${c.path}: file này chỉ worktree sang thư mục git của session`, path: c.path };
  }
  return { decision: 'allow', paths: [c.path] };
}

/** Bước shell (best-effort, AC-06-17): mục tiêu đọc / ghi của lệnh, hoặc deny. */
function shellTargets(tool: string, input: unknown, cfg: ChainConfig): Target[] | Verdict {
  const cmd = str(input, 'command');
  if (cmd === undefined) return { decision: 'deny', layer: 'parse', reason: `${tool}: thiếu command` };
  if (!cfg.shell) return { decision: 'deny', layer: 'shell', reason: `${tool}: chưa có bộ kiểm lệnh shell (fail-closed)` };
  const r = cfg.shell.paths(cmd, tool === 'PowerShell' ? 'powershell' : 'bash');
  if ('unparsable' in r) {
    return { decision: 'deny', layer: 'shell', reason: `lệnh không phân tích được${r.reason ? ` (${r.reason})` : ''} (kiểm lệnh shell: best-effort)` };
  }
  if (cfg.readScope === 'worktree' && r.inlineRead) {
    return { decision: 'deny', layer: 'shell', reason: 'lệnh thông dịch inline đọc file / chạy lệnh — không cho khi readScope: worktree; viết script trong worktree' };
  }
  if (r.inlineSensitive) return { decision: 'deny', layer: 'sensitive', reason: 'lệnh thông dịch inline nhắc tới mục nhạy cảm' };
  return [
    ...r.paths.map((raw) => ({ raw, access: 'read' as const })),
    ...(r.searches ?? []).map((raw) => ({ raw, access: 'search' as const })),
    ...(r.writes ?? []).map((raw) => ({ raw, access: 'write' as const })),
  ];
}

/** Bước 0–3. `env.cwd`: cwd của lần gọi tool. */
export function evaluateStatic(cfg: ChainConfig, tool: string, input: unknown, env: PathEnv): Verdict {
  if ((tool === 'Skill' && cfg.skills) || (tool === STRUCTURED_OUTPUT_TOOL && cfg.structuredOutput)) return { decision: 'allow', paths: [] };
  if (!PROFILE_TOOLS[cfg.profile].includes(tool)) {
    return { decision: 'deny', layer: 'profile', reason: `tool ${tool} không thuộc profile ${cfg.profile}` };
  }
  const shell = tool === 'Bash' || tool === 'PowerShell';
  const targets = shell ? shellTargets(tool, input, cfg) : fileTargets(tool, input, env.cwd, rulesOf(env));
  if (targets === null) return { decision: 'deny', layer: 'parse', reason: `${tool}: input sai định dạng` };
  if (!Array.isArray(targets)) return targets;
  const paths: string[] = [];
  for (const t of targets) {
    const v = checkTarget(t, cfg, env);
    if (v.decision === 'deny') return shell ? { ...v, reason: `${v.reason} (kiểm lệnh shell: best-effort)` } : v;
    paths.push(...v.paths);
  }
  return { decision: 'allow', paths };
}
