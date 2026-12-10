/**
 * kernel/guard — chuỗi kiểm tra mỗi lần gọi tool (02 §7.3), dừng ở deny đầu tiên. Mang từ spike S2 (`chain.ts`):
 *   0. parse đầu vào tool (thiếu / sai kiểu → deny, fail-closed)
 *   1. tool profile (§7.1)
 *   2. danh sách nhạy cảm built-in
 *   3. readScope (worktree + readAllow) — và ghi chỉ trong worktree (§7.1)
 * Phase 1 chưa có lexer lệnh shell (AC-06-17) và guard script của người dùng (bước 4) → Bash / PowerShell luôn bị
 * chặn (fail-closed) cho tới khi có. Hàm thuần + `realpath` tiêm vào.
 */
import type { ProviderToolProfile } from '@aidev/contracts';
import { canonicalize, globBase, isWithin, type PathEnv } from './paths.ts';
import { containsSensitive, matchSensitive, type SensitiveSet } from './sensitive.ts';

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
}

export type Layer = 'parse' | 'profile' | 'sensitive' | 'readScope' | 'shell';
export type Verdict = { decision: 'allow'; paths: string[] } | { decision: 'deny'; layer: Layer; reason: string; path?: string };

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

function scopeRoots(cfg: ChainConfig, access: Access): readonly string[] {
  return access === 'write' ? [cfg.worktree] : [cfg.worktree, ...cfg.readAllow];
}

function canonOrRaw(p: string, env: PathEnv): string {
  const c = canonicalize(p, env);
  return c.ok ? c.path : p;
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
  if (restricted && !scopeRoots(cfg, t.access).some((r) => isWithin(c.key, canonOrRaw(r, env)))) {
    const what = t.access === 'write' ? 'Ghi' : 'Đọc';
    return { decision: 'deny', layer: 'readScope', reason: `${what} ngoài phạm vi (${c.path}); chỉ được trong ${cfg.worktree}`, path: c.path };
  }
  return { decision: 'allow', paths: [c.path] };
}

/** Bước 0–3. `env.cwd`: cwd của lần gọi tool. */
export function evaluateStatic(cfg: ChainConfig, tool: string, input: unknown, env: PathEnv): Verdict {
  if (!PROFILE_TOOLS[cfg.profile].includes(tool)) {
    return { decision: 'deny', layer: 'profile', reason: `tool ${tool} không thuộc profile ${cfg.profile}` };
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    return { decision: 'deny', layer: 'shell', reason: `${tool}: kiểm lệnh shell chưa có ở Phase 1 (fail-closed)` };
  }
  const targets = fileTargets(tool, input, env.cwd);
  if (targets === null) return { decision: 'deny', layer: 'parse', reason: `${tool}: input sai định dạng` };
  const paths: string[] = [];
  for (const t of targets) {
    const v = checkTarget(t, cfg, env);
    if (v.decision === 'deny') return v;
    paths.push(...v.paths);
  }
  return { decision: 'allow', paths };
}
