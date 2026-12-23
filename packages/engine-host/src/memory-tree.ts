// Cổng `MemoryTreeReader` (F15 R2, 02 §3.9; T-15-03): `.aidev/memory/**/*.md` ở đúng một commit bằng adapter-git
// (`cat-file --batch`, kiểm mã băm từ commit), không đọc working tree, không fetch.
import { type GitClient, pathOidAt, readTreeFiles } from '@aidev/adapter-git';
import { MEMORY_DIR, MEMORY_STORE_LIMITS, type MemoryTreeReader } from '@aidev/service-memory';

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
