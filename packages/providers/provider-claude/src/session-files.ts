// File phiên Claude trên đĩa (F06 R17, F13 R9, T-06-43): đo dung lượng và xoá theo danh sách session id của aidev, chỉ
// trong thư mục cấu hình riêng `<AIDEV_HOME>/claude` (T-06-47), không bao giờ trong `~/.claude` của dev.
import fs from 'node:fs';
import path from 'node:path';
import type { ProviderSessionFiles } from '@aidev/contracts';

/** Session id của Claude Code là UUID. Id khác dạng (kể cả có ký tự đường dẫn) → bỏ qua. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Thư mục con của `CLAUDE_CONFIG_DIR` có thư mục mang đúng tên session id (CLI 2.1.337: `session-env`; `file-history` khi bật checkpoint). */
const ID_DIRS = ['session-env', 'file-history'] as const;
/** Windows: file vừa đóng có thể còn bị khoá một lúc. */
const RM = { recursive: true, force: true, maxRetries: 3, retryDelay: 100 } as const;

/** Id hợp lệ, không trùng, chữ thường. */
function sessionIds(ids: readonly string[]): Set<string> {
  return new Set(ids.map((id) => id.toLowerCase()).filter((id) => SESSION_ID.test(id)));
}

function children(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** So đường dẫn; Windows và macOS mặc định không phân biệt hoa thường. */
const samePath = (a: string, b: string): boolean => (process.platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase());

/**
 * `dir` (dựng từ `configDir` đã `realpath`) nằm đúng ở chỗ của nó: đường dẫn thật trùng `dir`, tức không cấp nào từ
 * `configDir` trở xuống là symlink / junction trỏ đi chỗ khác (ví dụ `projects` trỏ sang `~/.claude/projects`).
 */
function realDir(dir: string): boolean {
  try {
    return samePath(fs.realpathSync.native(dir), dir);
  } catch {
    return false;
  }
}

/**
 * Đường dẫn (file hoặc thư mục) thuộc từng session trong `configDir`, đo trên đĩa CLI 2.1.337 với model giả:
 * - `projects/<thư mục theo cwd>/<id>.jsonl` (transcript) và `projects/<…>/<id>/` (`tool-results/`, `subagents/`);
 * - `session-env/<id>/`, `file-history/<id>/`.
 * Mọi cấp thư mục đi qua (`projects`, thư mục project, `session-env`, `file-history`) phải là thư mục thật nằm trong
 * `configDir` (xem `realDir`); mục mang tên phiên phải là file / thư mục thật. Symlink (hay junction) không bị đi theo,
 * không bị xoá. `configDir` tự nó được chuẩn hoá bằng `realpath`. `sessions/<pid>.json` là sổ tiến trình của CLI (ghi
 * đè theo pid), không thuộc riêng phiên nào nên không đụng.
 */
export function claudeSessionPaths(configDir: string, ids: ReadonlySet<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (ids.size === 0) return out;
  let root: string;
  try {
    root = fs.realpathSync.native(configDir);
  } catch {
    return out;
  }
  const add = (id: string, p: string): void => {
    out.set(id, [...(out.get(id) ?? []), p]);
  };
  const take = (dir: string, want: 'file' | 'dir', name: (id: string) => string): void => {
    if (!realDir(dir)) return;
    const byName = new Map(children(dir).map((e) => [e.name.toLowerCase(), e]));
    for (const id of ids) {
      const e = byName.get(name(id));
      if (e && (want === 'file' ? e.isFile() : e.isDirectory())) add(id, path.join(dir, e.name));
    }
  };
  // `take` kiểm từng thư mục project bằng `realDir`, nên `projects` là liên kết thì mọi thư mục project bên dưới đều bị bỏ.
  const projects = path.join(root, 'projects');
  for (const p of children(projects)) {
    const dir = path.join(projects, p.name);
    take(dir, 'file', (id) => `${id}.jsonl`);
    take(dir, 'dir', (id) => id);
  }
  for (const d of ID_DIRS) take(path.join(root, d), 'dir', (id) => id);
  return out;
}

/** Tổng byte của file / cây thư mục, không đi theo symlink; mục không đọc được → 0. */
function bytesOf(p: string): number {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(p);
  } catch {
    return 0;
  }
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  return children(p).reduce((sum, e) => sum + bytesOf(path.join(p, e.name)), 0);
}

/**
 * Cổng file phiên của Claude trong `configDir`. Id không còn file → 0 byte, không lỗi. `deleted` đếm id có file mà sau
 * khi xoá không còn đường dẫn nào; xoá lỗi (file đang mở trên Windows) → id đó không được đếm, các id khác vẫn xoá tiếp.
 * Không dùng `deleteSession` của SDK: hàm đó tìm thư mục phiên theo `CLAUDE_CONFIG_DIR` của process engine (không đặt →
 * `~/.claude` của dev) và không dọn `session-env/`.
 */
export function claudeSessionFiles(configDir: string): ProviderSessionFiles {
  return {
    sessionFilesSize(sdkSessionIds) {
      let bytes = 0;
      for (const list of claudeSessionPaths(configDir, sessionIds(sdkSessionIds)).values()) for (const p of list) bytes += bytesOf(p);
      return Promise.resolve({ bytes });
    },
    deleteSessionFiles(sdkSessionIds) {
      let deleted = 0;
      for (const list of claudeSessionPaths(configDir, sessionIds(sdkSessionIds)).values()) {
        let ok = true;
        for (const p of list) {
          try {
            fs.rmSync(p, RM);
          } catch {
            ok = false;
          }
        }
        if (ok && list.every((p) => !fs.existsSync(p))) deleted += 1;
      }
      return Promise.resolve({ deleted });
    },
  };
}
