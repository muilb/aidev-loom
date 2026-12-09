/**
 * S2 — chuỗi kiểm tra mỗi lần gọi tool (02 §7.3), dừng ở deny đầu tiên:
 *   0. parse đầu vào tool (thiếu / sai kiểu → deny, fail-closed)
 *   1. tool profile (§7.1)
 *   2. danh sách nhạy cảm built-in
 *   3. readScope (worktree + readAllow) — và ghi chỉ trong worktree (§7.1)
 *   4. guard của người dùng (async, `guards.ts`)
 * Bước 0–3 thuần + `realpath` tiêm vào (`evaluateStatic`), chạy trong process engine, ~µs–ms.
 */
import { canonicalize, globBase, isWithin, type PathEnv } from './paths.ts';
import { containsSensitive, matchSensitive, type SensitiveSet } from './sensitive.ts';
import { extractShellTargets, inlineReadsFiles, type Dialect } from './shell.ts';

export type Profile = 'read-only' | 'workspace-write' | 'chat';
export type ReadScope = 'worktree' | 'unrestricted';

export const PROFILE_TOOLS: Record<Profile, readonly string[]> = {
  'read-only': ['Read', 'Glob', 'Grep'],
  'workspace-write': ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash', 'PowerShell'],
  chat: ['Read', 'Glob', 'Grep'],
};

export interface ChainConfig {
  profile: Profile;
  worktree: string;
  readScope: ReadScope;
  readAllow: string[];
  sensitive: SensitiveSet;
  /** Biến môi trường dùng để mở `$HOME`, `%APPDATA%`… trong lệnh shell (khoá chữ hoa). */
  vars: Record<string, string>;
}

export type Layer = 'parse' | 'profile' | 'sensitive' | 'readScope' | 'shell' | 'guard';
export type Verdict = { decision: 'allow'; paths: string[] } | { decision: 'deny'; layer: Layer; reason: string; path?: string };

type Access = 'read' | 'write' | 'list' | 'search';
interface Target {
  raw: string;
  access: Access;
  cwd?: string;
}

function str(input: unknown, key: string): string | undefined {
  const v = (input as Record<string, unknown> | null)?.[key];
  return typeof v === 'string' ? v : undefined;
}

/** Mục tiêu đường dẫn của tool file. `null` = input sai. */
export function fileTargets(tool: string, input: unknown, cwd: string): Target[] | null {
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
      const gb = globBase(pat);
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

function scopeRoots(cfg: ChainConfig, access: Access): string[] {
  return access === 'write' ? [cfg.worktree] : [cfg.worktree, ...cfg.readAllow];
}

/** Kiểm một đường dẫn qua bước 2 và 3. */
function checkTarget(t: Target, cfg: ChainConfig, env: PathEnv): Verdict {
  if (t.raw.startsWith('\u0000')) return { decision: 'deny', layer: 'parse', reason: t.raw.slice(1) };
  const c = canonicalize(t.raw, t.cwd ? { ...env, cwd: canonOrRaw(t.cwd, env) } : env);
  if (!c.ok) return { decision: 'deny', layer: 'parse', reason: `đường dẫn không chuẩn hoá được (${c.reason}): ${t.raw}`, path: t.raw };
  const hit = matchSensitive(c.key, cfg.sensitive);
  if (hit) return { decision: 'deny', layer: 'sensitive', reason: `${c.path} thuộc danh sách nhạy cảm (${hit.label})`, path: c.path };
  if (t.access === 'search' || (t.access === 'list' && cfg.readScope === 'unrestricted')) {
    const inner = containsSensitive(c.key, cfg.sensitive);
    if (inner) return { decision: 'deny', layer: 'sensitive', reason: `${c.path} chứa mục nhạy cảm (${inner.label}) — thu hẹp path`, path: c.path };
  }
  const restricted = t.access === 'write' || cfg.readScope === 'worktree';
  if (restricted && !scopeRoots(cfg, t.access).some((r) => isWithin(c.key, r))) {
    const what = t.access === 'write' ? 'Ghi' : 'Đọc';
    return { decision: 'deny', layer: 'readScope', reason: `${what} ngoài phạm vi (${c.path}); chỉ được trong worktree ${cfg.worktree}`, path: c.path };
  }
  return { decision: 'allow', paths: [c.path] };
}

function canonOrRaw(p: string, env: PathEnv): string {
  const c = canonicalize(p, env);
  return c.ok ? c.path : p;
}

/** Bước shell (best-effort): đối số đường dẫn, redirect, `cd`, thông dịch inline. */
function shellTargets(tool: string, input: unknown, cfg: ChainConfig, env: PathEnv): Target[] | Verdict {
  const cmd = str(input, 'command');
  if (cmd === undefined) return { decision: 'deny', layer: 'parse', reason: `${tool}: thiếu command` };
  const dialect: Dialect = tool === 'PowerShell' ? 'powershell' : 'bash';
  const st = extractShellTargets(cmd, dialect, env.cwd, cfg.vars);
  if (cfg.readScope === 'worktree') {
    if (st.opaque.length) return { decision: 'deny', layer: 'shell', reason: `lệnh không phân tích được khi readScope: worktree (${st.opaque[0]})` };
    const reader = st.inline.find((i) => inlineReadsFiles(i.code));
    if (reader) return { decision: 'deny', layer: 'shell', reason: `${reader.interp} inline đọc file/chạy lệnh — không cho khi readScope: worktree; viết script trong worktree` };
  } else {
    const leak = st.inline.find((i) => /\.ssh|\.aws|\.azure|id_rsa|id_ed25519|\.env\b|credentials|\.npmrc|auth\.json/i.test(i.code));
    if (leak) return { decision: 'deny', layer: 'sensitive', reason: `${leak.interp} inline nhắc tới mục nhạy cảm` };
  }
  return st.paths.map((p) => ({ raw: p.raw, access: 'read' as const, cwd: p.cwd }));
}

/** Bước 0–3. `cwd`: cwd của lần gọi tool (input hook). */
export function evaluateStatic(cfg: ChainConfig, tool: string, input: unknown, env: PathEnv): Verdict {
  if (!PROFILE_TOOLS[cfg.profile].includes(tool)) {
    return { decision: 'deny', layer: 'profile', reason: `tool ${tool} không thuộc profile ${cfg.profile}` };
  }
  let targets: Target[] | Verdict | null;
  if (tool === 'Bash' || tool === 'PowerShell') targets = shellTargets(tool, input, cfg, env);
  else targets = fileTargets(tool, input, env.cwd);
  if (targets === null) return { decision: 'deny', layer: 'parse', reason: `${tool}: input sai định dạng` };
  if (!Array.isArray(targets)) return targets;
  const paths: string[] = [];
  for (const t of targets) {
    const v = checkTarget(t, cfg, env);
    if (v.decision === 'deny') {
      return tool === 'Bash' || tool === 'PowerShell' ? { ...v, reason: `${v.reason} (kiểm lệnh shell: best-effort)` } : v;
    }
    paths.push(...v.paths);
  }
  return { decision: 'allow', paths };
}
