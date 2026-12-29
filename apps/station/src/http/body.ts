// Đọc thân yêu cầu JSON, có trần: máy lạ trong mạng không làm trạm hết bộ nhớ được.
import type { IncomingMessage } from 'node:http';
import { HttpRefusal } from './replies.ts';

/** Lệnh dài nhất hợp lệ là đóng sprint với 5 000 thẻ và lưu thẻ có yêu cầu dài nhất, đều dưới 300 KB. */
export const MAX_BODY_BYTES = 1024 * 1024;

export async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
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
