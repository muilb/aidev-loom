// Kích thước file lõi M0 (`CLAUDE.md` / `AGENTS.md`, F15 R1) ở commit cấu hình cho `memory.config` (tab Memory, F12 R3b; T-12-33).
import { type GitClient, readPathsAt } from '@aidev/adapter-git';
import { MEMORY_CORE_FILES } from '@aidev/contracts';
import type { CoreFileSizes } from '@aidev/service-memory';

/** Chỉ đọc mục tree và cỡ blob (trần 0 byte: không giữ nội dung); file không có ở commit thì bỏ; không phải file thường → `bytes: null`. */
export function gitCoreFileSizes(git: GitClient): CoreFileSizes {
  return async (root, sha) => {
    const read = await readPathsAt(git, root, sha, MEMORY_CORE_FILES, 0);
    return MEMORY_CORE_FILES.flatMap((path) => {
      const r = read.get(path);
      if (!r || ('problem' in r && r.problem === 'missing')) return [];
      return [{ path, bytes: 'bytes' in r ? r.bytes : null }];
    });
  };
}
