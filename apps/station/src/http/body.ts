// Đọc thân yêu cầu JSON, có trần.
import type { IncomingMessage } from 'node:http';
import { HttpRefusal } from './replies.ts';

/** Lệnh dài nhất hợp lệ là đóng sprint với 5 000 thẻ và lưu thẻ có yêu cầu dài nhất, đều dưới 300 KB. */
export const MAX_BODY_BYTES = 1024 * 1024;

export async function readJson(req: IncomingMessage): Promise<unknown> {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) throw new HttpRefusal('too_large');
  const chunks: Buffer[] = [];
  let size = 0;
  // Quá trần thì ngừng đọc mà không huỷ `req`, để còn trả lỗi được trên kết nối đó.
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpRefusal('too_large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpRefusal('invalid_input');
  }
}
