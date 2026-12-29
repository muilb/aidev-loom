// File phiên Codex trên đĩa (F06 R17, F13 R9, T-06-43): đo dung lượng và xoá theo danh sách thread id của aidev.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickAgentEnv, type ProviderSessionFiles } from '@aidev/contracts';
import { CODEX_AUTH_ENV } from './manifest.ts';

/**
 * Thread id của Codex là UUID. Chỉ nhận đúng dạng này: `codex delete` nhận cả **tên phiên**, nên một id khác dạng có thể
 * trúng phiên khác của dev; id chứa ký tự đường dẫn cũng không lọt vào được.
 */
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** `rollout-<thời điểm>-<threadId>.jsonl` (có thể nén `.jsonl.zst`), nằm dưới `sessions/YYYY/MM/DD/` (S9). */
const ROLLOUT = /^rollout-.+-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/i;
/** Độ sâu tối đa khi duyệt `sessions/` (YYYY/MM/DD → 3 cấp thư mục, chừa một cấp). */
const MAX_DEPTH = 4;
/** Hạn mỗi lệnh `codex delete`: lúc máy Windows đang tải, `codex.exe` có thể khởi động chậm (review #267). */
const DELETE_TIMEOUT_MS = 60_000;

/** Xoá một thread bằng CLI của Codex; `true` khi lệnh thoát 0. */
export type CodexThreadDelete = (threadId: string) => Promise<boolean>;

export interface CodexSessionFilesOptions {
  env: Readonly<Record<string, string | undefined>>;
  homeDir?: string;
  /** Mặc định `codex delete --force <threadId>` bằng `codexPathOverride` hoặc file chạy native đi kèm SDK. */
  deleteThread?: CodexThreadDelete;
  codexPathOverride?: string;
  /** File chạy native của Codex (provider truyền `codexBinary`); không có → không xoá gì. */
  binary?: () => string | undefined;
}

/** `$CODEX_HOME/sessions` (mặc định `~/.codex/sessions`). aidev không đổi `CODEX_HOME` (đăng nhập đi theo, S9). */
export function codexSessionsDir(env: Readonly<Record<string, string | undefined>>, home: string = os.homedir()): string {
  return path.join(env['CODEX_HOME']?.trim() || path.join(home, '.codex'), 'sessions');
}

/** Id hợp lệ, không trùng, chữ thường. */
function threadIds(ids: readonly string[]): Set<string> {
  return new Set(ids.map((id) => id.toLowerCase()).filter((id) => THREAD_ID.test(id)));
}

/** File rollout của các id cần tìm: id → đường dẫn. Thư mục không có / không đọc được → bỏ qua. */
export function rolloutFiles(dir: string, ids: ReadonlySet<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (ids.size === 0) return out;
  const walk = (d: string, depth: number): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH) walk(p, depth + 1);
        continue;
      }
      if (!e.isFile()) continue; // symlink và loại khác: không đụng
      const id = ROLLOUT.exec(e.name)?.[1]?.toLowerCase();
      if (id === undefined || !ids.has(id)) continue;
      const list = out.get(id) ?? [];
      list.push(p);
      out.set(id, list);
    }
  };
  walk(dir, 1);
  return out;
}

function fileSize(p: string): number {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

/**
 * Tắt plugin cho riêng lệnh xoá: không thì `codex` chạy `git` tải danh mục plugin mỗi lần gọi, có lúc gần hết
 * `DELETE_TIMEOUT_MS`. Dùng `-c`, không dùng `--disable`: bản Codex không biết tên tính năng thì `--disable` làm lệnh lỗi.
 */
const NO_PLUGINS = ['-c', 'features.plugins=false'];

/** `codex delete --force <threadId>`: Codex tự xoá rollout và bản ghi của thread trong state DB của nó. */
export function defaultThreadDelete(opts: CodexSessionFilesOptions): CodexThreadDelete {
  return (threadId) => {
    const env = pickAgentEnv(opts.env, CODEX_AUTH_ENV);
    const cmd = opts.codexPathOverride || opts.binary?.();
    if (!cmd) return Promise.resolve(false);
    return new Promise((resolve) => {
      execFile(cmd, ['delete', ...NO_PLUGINS, '--force', threadId], { env, timeout: DELETE_TIMEOUT_MS, windowsHide: true }, (err) => resolve(!err));
    });
  };
}

/**
 * Cổng file phiên của Codex. Chỉ đụng rollout có đúng thread id trong danh sách; id không còn file → 0 byte và không gọi
 * CLI. `deleted` đếm id có file mà sau lệnh xoá không còn file nào; lệnh lỗi hoặc còn file mà lệnh không xoá thêm được →
 * id đó không được đếm.
 */
export function codexSessionFiles(opts: CodexSessionFilesOptions): ProviderSessionFiles {
  const dir = (): string => codexSessionsDir(opts.env, opts.homeDir);
  const del = opts.deleteThread ?? defaultThreadDelete(opts);
  return {
    sessionFilesSize(sdkSessionIds) {
      let bytes = 0;
      for (const files of rolloutFiles(dir(), threadIds(sdkSessionIds)).values()) for (const f of files) bytes += fileSize(f);
      return Promise.resolve({ bytes });
    },
    async deleteSessionFiles(sdkSessionIds) {
      const ids = threadIds(sdkSessionIds);
      const found = rolloutFiles(dir(), ids);
      let deleted = 0;
      // Lần lượt: Codex khoá state DB của nó, chạy song song dễ đụng khoá.
      for (const [id, files] of found) {
        // Trên Windows một lệnh chỉ xoá một rollout của thread (lệnh vẫn thoát 0): gọi lại khi còn file và lần trước có
        // tiến triển, tối đa số file tìm thấy.
        let left = files;
        for (let i = 0; i < files.length && left.length > 0; i += 1) {
          if (!(await del(id))) break;
          const now = left.filter((f) => fs.existsSync(f));
          const progressed = now.length < left.length;
          left = now;
          if (!progressed) break;
        }
        if (left.length === 0) deleted += 1;
      }
      return { deleted };
    },
  };
}
