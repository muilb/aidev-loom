// Cổng `MemoryTreeReader` (F15 R2, 02 §3.9; T-15-03): `.aidev/memory/**/*.md` ở đúng một commit bằng adapter-git
// (`cat-file --batch`, kiểm mã băm từ commit), không đọc working tree, không fetch.
// Khe memory của snapshot (T-15-09): project + commit cấu hình, `.aidev/memory.yaml` ở commit đó, ba nguồn v1.
import { type GitClient, commitOf, configCommitOf, listPathsAt, pathOidAt, readTreeFiles } from '@aidev/adapter-git';
import type { Db } from '@aidev/contracts';
import { configRef } from '@aidev/service-config';
import {
  MEMORY_CONFIG_FILE, MEMORY_CONFIG_MAX_BYTES, MEMORY_DIR, MEMORY_STORE_LIMITS, type MemoryDeps, type MemorySnapshotDeps, type MemoryTreeReader,
  createEpisodeSource, createPersonalSource, createTeamSource, memorySnapshotSlots,
} from '@aidev/service-memory';
import type { KernelRuntime } from '@aidev/kernel';
import { createProjectStore } from '@aidev/service-project';

/** null = không phải UTF-8 (giải mã lỏng sẽ đổi byte lạ thành U+FFFD mà không ai biết). */
function utf8(data: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

export function gitMemoryTree(git: GitClient): MemoryTreeReader {
  return {
    treeHash: (root, sha) => pathOidAt(git, root, sha, MEMORY_DIR),
    async read(root, sha) {
      // `.aidev/memory` là file thường thì cũng đọc, để thành lỗi định dạng thay vì kho rỗng.
      const only = (p: string) => p.endsWith('.md') || p === MEMORY_DIR;
      const t = await readTreeFiles(git, root, sha, [MEMORY_DIR], { ...MEMORY_STORE_LIMITS, only });
      if ('tooLarge' in t) return t;
      const read = t.files.map((f) => ({ path: f.path, text: utf8(f.data) }));
      return {
        files: read.flatMap(({ path, text }) => (text === null ? [] : [{ path, text }])),
        skipped: [...t.skipped.map((s) => ({ path: s.path, reason: s.kind })), ...read.filter((f) => f.text === null).map((f) => ({ path: f.path, reason: 'not_utf8' as const }))],
      };
    },
  };
}

/** Các cổng git của `registerMemoryHandlers`. Commit cấu hình của project lấy như `projectWorkflowSource` (02 §3.9, lần fetch gần nhất). */
export function gitMemoryPorts(git: GitClient, db: Db): Required<Pick<MemoryDeps, 'tree' | 'files' | 'commit'>> {
  const store = createProjectStore(db);
  return {
    tree: gitMemoryTree(git),
    files: (root, sha) => listPathsAt(git, root, sha),
    async commit(projectId) {
      const row = store.getActive(projectId);
      if (!row) return null;
      const { remote, baseBranch, lastFetchAt } = row.meta;
      return { root: row.path, configSha: await configCommitOf(git, row.path, configRef({ remote, baseBranch, lastFetchAt })) };
    },
  };
}

/**
 * Cổng của `memorySnapshotSlots` (T-15-09). Commit cấu hình như các khe khác (`configRef`: `configAt` của session, vắng →
 * `origin/<base>` đã fetch / branch base / HEAD). Phần ghi đè memory của project trên máy chưa có (T-12-33) → `{}`.
 */
export function memorySnapshotDeps(d: { git: GitClient; db: Db; onError?: ((err: unknown) => void) | undefined }): MemorySnapshotDeps {
  const store = createProjectStore(d.db);
  return {
    async project(id, at) {
      const row = store.getActive(id);
      if (!row) return null;
      const { remote, baseBranch, lastFetchAt } = row.meta;
      const sha = await commitOf(d.git, row.path, configRef({ remote, baseBranch, lastFetchAt, ...(at === undefined ? {} : { configAt: at }) }));
      return sha === null ? null : { root: row.path, configSha: sha, settings: {} };
    },
    async configFile(root, sha) {
      const max = MEMORY_CONFIG_MAX_BYTES;
      const t = await readTreeFiles(d.git, root, sha, [MEMORY_CONFIG_FILE], { maxFiles: 1, maxBytes: max, maxFileBytes: max, only: (p) => p === MEMORY_CONFIG_FILE });
      if ('tooLarge' in t) return { skipped: 'too_large' };
      const [file] = t.files;
      if (file) {
        const text = utf8(file.data);
        return text === null ? { skipped: 'not_utf8' } : { text };
      }
      const [skip] = t.skipped;
      return skip ? { skipped: skip.kind } : null;
    },
    sources: { team: createTeamSource({ reader: gitMemoryTree(d.git), onError: d.onError }), episodes: createEpisodeSource({ db: d.db }), personal: createPersonalSource({ db: d.db }) },
    onError: d.onError,
  };
}

/** Phiên bản nguồn + cấu hình memory vào snapshot của mọi session tạo sau (F15 R54, T-15-09); gắn sau các khe đã có. */
export function attachMemorySnapshot(runtime: Pick<KernelRuntime, 'snapshotSlots'>, d: Parameters<typeof memorySnapshotDeps>[0]): void {
  runtime.snapshotSlots = [...(runtime.snapshotSlots ?? []), ...memorySnapshotSlots(memorySnapshotDeps(d))];
}
