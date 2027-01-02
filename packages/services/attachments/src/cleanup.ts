// Dọn đính kèm đã gửi (F18 R19; T-18-12). Theo cả session: hai đính kèm cùng nội dung trong một session dùng chung một file.
// Session nào đến hạn và file phiên của SDK do `service-data-cleanup` lo; ở đây chỉ có file và dòng của đính kèm.
import fs from 'node:fs';
import path from 'node:path';
import type { Id } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

export interface AttachmentCleanup {
  /** Session còn file đính kèm, và tổng cỡ file. */
  kept(): { sessionId: Id; bytes: number }[];
  /** Xoá mọi file đính kèm của session rồi ghi `cleaned`. Ném lỗi khi chưa xoá hết: các dòng vẫn `kept` để lần sau dọn tiếp. */
  clean(sessionId: Id): void;
  /** Xoá file không có dòng `kept` nào, sót lại khi app tắt giữa lúc gửi. `stopped` trả `true` thì thôi. */
  sweep(stopped: () => boolean): Promise<void>;
}

/** File do app ghi: mã SHA-256, có thể thêm đuôi của file tạm. Tên khác thì không đụng. */
const OURS = /^[0-9a-f]{64}(\.|$)/;
/** Xem chừng này session rồi nhường lượt cho việc khác của engine. */
const SESSIONS_PER_YIELD = 20;
const samePath = (a: string, b: string): boolean => (process.platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase());

export function attachmentCleanup({ db, home, onError }: Pick<KernelServices, 'db'> & { home: string; onError: (err: unknown) => void }): AttachmentCleanup {
  const sessions = path.join(home, 'sessions');

  /** Thư mục `inputs/` của session. `null` = không có. Có liên kết trỏ đi chỗ khác thì ném lỗi, không đi theo. */
  function inputsOf(sessionId: string): string | null {
    const dir = path.join(sessions, sessionId, 'inputs');
    if (path.basename(sessionId) !== sessionId || !fs.lstatSync(dir, { throwIfNoEntry: false })) return null;
    if (!samePath(fs.realpathSync.native(dir), path.join(fs.realpathSync.native(home), 'sessions', sessionId, 'inputs'))) throw new Error('attachments: thư mục đính kèm là liên kết');
    return dir;
  }

  /** Không nhường lượt ở giữa: lúc gửi, file có trước dòng của nó trong cùng một nhịp. */
  function sweepOne(sessionId: string): void {
    const dir = inputsOf(sessionId);
    if (!dir) return;
    const files = fs.readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && OURS.test(f.name));
    if (files.length === 0) return;
    const rows = db.prepare("SELECT DISTINCT hash FROM session_inputs WHERE session_id = ? AND state = 'kept'").all<{ hash: string }>(sessionId);
    const used = new Set(rows.map((r) => r.hash));
    for (const { name } of files) if (!used.has(name)) fs.rmSync(path.join(dir, name), { force: true });
  }

  return {
    kept: () =>
      db.prepare(`SELECT session_id AS sessionId, SUM(bytes) AS bytes FROM (SELECT DISTINCT session_id, hash, bytes FROM session_inputs WHERE state = 'kept')
        GROUP BY session_id ORDER BY session_id`).all<{ sessionId: Id; bytes: number }>(),
    clean(sessionId) {
      const dir = inputsOf(sessionId);
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
      db.prepare("UPDATE session_inputs SET state = 'cleaned' WHERE session_id = ?").run(sessionId);
    },
    async sweep(stopped) {
      const ids = fs.existsSync(sessions) ? fs.readdirSync(sessions) : [];
      for (const [i, id] of ids.entries()) {
        if (i % SESSIONS_PER_YIELD === 0) await new Promise((next) => setImmediate(next));
        if (stopped()) return;
        try {
          sweepOne(id);
        } catch (err) {
          onError(err); // file đang bị giữ: lần mở app sau xoá
        }
      }
    },
  };
}
