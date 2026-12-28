// Nguồn memory `team` (F15 R2, R8, R18; 02 §3.9; T-15-03): `.aidev/memory/**/*.md` ở commit cấu hình qua cổng
// `MemoryTreeReader`, không bao giờ đọc working tree. Mục sai không thành unit mà vào danh sách lỗi; không đọc được git thì ném.
import type { MemoryLintIssue, MemoryLoadRef, MemorySource, MemoryUnit } from '@aidev/contracts';
import { formatIssue, MEMORY_DIR, parseEntry, type TeamEntry } from './entry.ts';

/** Trần của kho (spec không nêu; AC-15-26 đo ở 1 000 mục). File quá lớn → bỏ riêng file đó; cả kho vượt → không đọc mục nào, báo lỗi. */
export const MEMORY_STORE_LIMITS = { maxFiles: 5000, maxBytes: 16 * 1024 * 1024, maxFileBytes: 32 * 1024 } as const;

const SKIP_REASONS = {
  symlink: 'Là symlink, không đọc',
  submodule: 'Là submodule, không đọc',
  too_large: `File lớn hơn ${MEMORY_STORE_LIMITS.maxFileBytes / 1024} KB`,
  not_utf8: 'Không phải văn bản UTF-8',
} as const;

/** Kho ở một commit: file `.md` thường và thứ bị bỏ, hoặc số đo khi cả kho vượt `MEMORY_STORE_LIMITS`. */
export type MemoryTree =
  | { files: readonly { path: string; text: string }[]; skipped: readonly { path: string; reason: keyof typeof SKIP_REASONS }[] }
  | { tooLarge: { files: number; bytes: number } };

/** Cổng đọc kho ở đúng một commit (sha đầy đủ), engine-host cài bằng `adapters/git`. Không đọc được commit / git → ném. */
export interface MemoryTreeReader {
  /** Tree hash của `.aidev/memory`; null = commit đọc được nhưng không có kho. */
  treeHash(root: string, sha: string): Promise<string | null>;
  read(root: string, sha: string): Promise<MemoryTree>;
}

/** Kho đã đọc. Dùng chung từ cache: bên nhận không sửa tại chỗ. */
export interface TeamMemory {
  /** null = project chưa có kho. */
  treeHash: string | null;
  /** Mục hợp lệ kèm frontmatter đủ, theo thứ tự đường dẫn (lint R21 dùng). */
  entries: readonly TeamEntry[];
  units: readonly MemoryUnit[];
  /** Mọi lỗi R15 của kho (màn Memory, `memory.lint`). */
  issues: readonly MemoryLintIssue[];
  /** Cả kho vượt `MEMORY_STORE_LIMITS`: chưa đọc mục nào, khác với kho rỗng. */
  tooLarge?: true;
}

export interface TeamSource extends MemorySource {
  inspect(ref: Pick<MemoryLoadRef, 'root' | 'configSha'>): Promise<TeamMemory>;
}

/** Phiên bản của nguồn khi commit chưa có `.aidev/memory`. */
export const NO_STORE_VERSION = 'none';
const CACHE_MAX = 8;

/** `links` chỉ giữ `id` có trong `known`: unit không trỏ tới mục không tồn tại hay mục bị loại (R7, R15). */
function toUnit({ path, frontmatter: f, body, links }: TeamEntry, version: string, known: ReadonlySet<string>): MemoryUnit {
  return {
    id: f.id, tier: f.type === 'howto' ? 'procedural' : 'semantic', scope: 'team', kind: f.type, title: f.title, summary: f.summary, body,
    paths: f.paths, tags: f.tags, links: links.filter((id) => known.has(id)), status: f.status,
    provenance: { source: 'team', version, path, ...(f.sources ? { sources: f.sources } : {}) },
  };
}

async function load(tree: MemoryTree, treeHash: string): Promise<TeamMemory> {
  if ('tooLarge' in tree) {
    const { maxFiles, maxBytes } = MEMORY_STORE_LIMITS;
    const message = `Kho có ${tree.tooLarge.files} file, ${tree.tooLarge.bytes} byte, vượt trần ${maxFiles} file / ${maxBytes / 1024 / 1024} MB: không đọc mục nào`;
    return { treeHash, entries: [], units: [], issues: [formatIssue(MEMORY_DIR, message)], tooLarge: true };
  }
  const issues = tree.skipped.map((s) => formatIssue(s.path, SKIP_REASONS[s.reason]));
  const byId = new Map<string, TeamEntry[]>();
  for (const f of tree.files) {
    // Nhường event loop giữa các file: kho lớn mất cả giây để parse.
    await new Promise<void>((r) => setImmediate(r));
    const r = parseEntry(f.path, f.text);
    if ('issues' in r) issues.push(...r.issues);
    else byId.set(r.entry.frontmatter.id, [...(byId.get(r.entry.frontmatter.id) ?? []), r.entry]);
  }
  // Trùng `id`: không biết bản nào đúng nên bỏ mọi bản, không chọn theo tên thư mục.
  const entries: TeamEntry[] = [];
  for (const [id, same] of byId) {
    if (same.length === 1) entries.push(...same);
    else issues.push(...same.map((e) => formatIssue(e.path, `Trùng id với ${same.length - 1} file khác trong kho`, { code: 'duplicate_id', field: 'id', unitId: id })));
  }
  const known = new Set(entries.map((e) => e.frontmatter.id));
  return { treeHash, entries, units: entries.map((e) => toUnit(e, treeHash, known)), issues };
}

/** Nguồn `team`. Cache theo tree hash (nội dung một tree không đổi, kể cả giữa các project); lỗi đọc không giữ lại. */
export function createTeamSource({ reader, onError }: { reader: MemoryTreeReader; onError?: ((err: unknown) => void) | undefined }): TeamSource {
  const cache = new Map<string, Promise<TeamMemory>>();
  const fresh = async (root: string, sha: string, hash: string): Promise<TeamMemory> => {
    const m = await load(await reader.read(root, sha), hash);
    const [first] = m.issues;
    if (first) onError?.(new Error(`memory nhóm ${hash.slice(0, 12)}: ${m.issues.length} lỗi định dạng, mục sai bị bỏ; lỗi đầu ở ${first.file}: ${first.message}`));
    return m;
  };
  const inspect: TeamSource['inspect'] = async ({ root, configSha }) => {
    const hash = await reader.treeHash(root, configSha);
    if (hash === null) return { treeHash: null, entries: [], units: [], issues: [] };
    const hit = cache.get(hash);
    if (hit) return hit;
    const loading = fresh(root, configSha, hash);
    cache.set(hash, loading);
    loading.catch(() => cache.delete(hash));
    for (const old of [...cache.keys()].slice(0, -CACHE_MAX)) cache.delete(old);
    return loading;
  };
  return {
    id: 'team',
    // Tầng chính của kho; mục `howto` là `procedural` ở từng unit (R1).
    tier: 'semantic',
    inspect,
    version: async (ref) => (await reader.treeHash(ref.root, ref.configSha)) ?? NO_STORE_VERSION,
    load: async (ref) => {
      const m = await inspect(ref);
      // Kho vượt trần: ném, để index không lưu nhầm thành kho rỗng (R9). Màn Memory và lint vẫn có lỗi này ở `inspect().issues`.
      if (m.tooLarge) throw new Error(`memory nhóm ${(m.treeHash ?? '').slice(0, 12)}: ${m.issues[0]?.message ?? 'kho quá lớn'}`);
      return [...m.units];
    },
  };
}
