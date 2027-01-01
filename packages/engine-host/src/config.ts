// Cổng `ConfigGitPort` của service-config (F12 R2, R2b; INV-21; T-12-15): adapter-git `readConfigTree` đọc `.aidev/` ở
// commit cấu hình (không đọc working tree), engine-host parse YAML; `lastCommitOf` (`git log -1`) cho diff tin cậy lại.
// Parse lỗi → `data: undefined` (bỏ qua tài liệu).
import { aidevDiffers, configCommitOf, configFileAt, lastCommitOf, readConfigTree, readFileAt, uncommittedFiles, withRefView } from '@aidev/adapter-git';
import type { ConfigGitPort } from '@aidev/service-project';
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
export function gitConfigReader(git: EngineGit, onError: (err: unknown) => void): ConfigGitPort {
  return {
    async read(root, ref) {
      const tree = await readConfigTree(git.git, root, ref);
      if (!tree) return null;
      if (tree.tooLarge.length > 0) onError(new Error(`engine-host: .aidev quá lớn, bỏ qua: ${tree.tooLarge.join(', ')}`));
      return {
        configSha: tree.sha,
        files: tree.files,
        configFiles: tree.configFiles,
        documents: tree.texts.map((t) => ({ path: t.path, data: parseYaml(t.text) })),
      };
    },
    lastCommit: (root, sha, file) => lastCommitOf(git.git, root, sha, file),
    // Một file cấu hình ở một ref, đuôi `.yaml` hay `.yml` (02 §3.9; T-12-16, T-05-67). Quá 64 KB, hay là thư mục → `data: undefined` (service-config
    // coi là lỗi, không coi như không có file). Kho git thiếu hay hỏng object → ném.
    async readDoc(root, ref, file) {
      const sha = await configCommitOf(git.git, root, ref);
      if (!sha) return null;
      const use = await configFileAt(git.git, root, sha, file);
      const f = use && (await readFileAt(git.git, root, sha, use.path));
      if (!f) return { sha, present: false };
      return { sha, present: true, ...use, ...('text' in f ? { data: parseYaml(f.text) } : {}) };
    },
    // `.aidev/` của commit cấu hình khác bản nhóm đã áp (badge ⓘ, T-12-44; cả bản dự phòng): so tree hash như workspace (F10).
    teamConfigDiffers: (root, teamSha, configSha) => aidevDiffers(git.git, root, teamSha, configSha),
    // Cờ "chưa commit" theo file của `project.config` (AC-12-13, T-12-17).
    uncommitted: (root, sha, dir) => uncommittedFiles(git.git, root, sha, dir),
    refView: (fn) => withRefView(fn),
  };
}
