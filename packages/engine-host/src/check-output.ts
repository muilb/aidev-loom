// `CheckOutputPort` của tab Kiểm tra / thẻ duyệt (`session.checks`, F03 R6, T-03-12): đọc đuôi file output của check.
// Log ghi ở `<AIDEV_HOME>/sessions/<id>/artifacts/checks/<tên>-<n>.log` (`checks.ts`, `writeCheckOutput`; đã che secret
// khi ghi, INV-12). Chỉ đọc file nằm trong `<AIDEV_HOME>/sessions/<id>/` của đúng session đó, kể cả sau khi theo liên kết.
import fs from 'node:fs';
import path from 'node:path';
import type { CheckOutputPort } from '@aidev/service-session-views';

type Tail = { text: string; truncated: boolean };

/** `p` nằm trong `root` (không bằng `root`). `path.relative` của Windows so không phân biệt hoa thường. */
function within(root: string, p: string): boolean {
  const rel = path.relative(root, p);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

const isMissing = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

async function realOrNull(p: string): Promise<string | null> {
  try {
    return await fs.promises.realpath(p);
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/** `maxBytes` byte cuối của file thường `file`; `truncated` = file dài hơn. */
async function readTail(file: string, maxBytes: number): Promise<Tail | null> {
  const st = await fs.promises.stat(file);
  // Không mở thư mục, pipe, thiết bị.
  if (!st.isFile()) return null;
  const fh = await fs.promises.open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    const len = Math.max(0, Math.min(size, maxBytes));
    const buf = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const { bytesRead } = await fh.read(buf, got, len - got, size - len + got);
      if (bytesRead === 0) break;
      got += bytesRead;
    }
    return { text: buf.subarray(0, got).toString('utf8'), truncated: size > maxBytes };
  } finally {
    await fh.close();
  }
}

export function checkOutputPort(aidevHome: string): CheckOutputPort {
  const sessions = path.resolve(aidevHome, 'sessions');
  return {
    async tail(sessionId, outputPath, maxBytes) {
      const root = path.resolve(sessions, sessionId);
      if (path.dirname(root) !== sessions || !within(sessions, root)) throw new Error('engine-host: mã session không hợp lệ cho output check');
      const file = path.resolve(root, outputPath);
      if (!within(root, file)) throw new Error('engine-host: output check nằm ngoài thư mục session');
      const realRoot = await realOrNull(root);
      const real = realRoot === null ? null : await realOrNull(file);
      if (realRoot === null || real === null) return null;
      if (!within(realRoot, real)) throw new Error('engine-host: output check nằm ngoài thư mục session');
      try {
        return await readTail(real, maxBytes);
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
  };
}
