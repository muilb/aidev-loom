// Cổng `ConfigReader` của service-project (F12 R2, R2b; INV-21): adapter-git `readConfigTree` đọc `.aidev/` ở commit
// cấu hình (không đọc working tree), engine-host parse YAML. Parse lỗi → `data: undefined` (kernel bỏ qua tài liệu).
import { readConfigTree } from '@aidev/adapter-git';
import type { ConfigReader } from '@aidev/service-project';
import { parse } from 'yaml';
import type { EngineGit } from './runtime.ts';

function parseYaml(text: string): unknown {
  try {
    return parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * `tooLarge` (file > 64 KB) chưa có chỗ trong `ConfigSnapshot` → chỉ báo `onError`; lệnh trong file đó không vào
 * tập cần tin cậy. Đã báo điều phối (spec thiếu), không tự quyết cách hiện cho người dùng.
 */
export function gitConfigReader(git: EngineGit, onError: (err: unknown) => void): ConfigReader {
  return {
    async read(root, ref) {
      const tree = await readConfigTree(git.git, root, ref);
      if (!tree) return null;
      if (tree.tooLarge.length > 0) onError(new Error(`engine-host: .aidev quá lớn, bỏ qua: ${tree.tooLarge.join(', ')}`));
      return {
        configSha: tree.sha,
        files: tree.files,
        documents: tree.texts.map((t) => ({ path: t.path, data: parseYaml(t.text) })),
      };
    },
  };
}
