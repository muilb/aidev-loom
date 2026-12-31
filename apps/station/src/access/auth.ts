// Xác thực khoá máy ở `Authorization: Bearer` (F17 R1, R4). Mọi đường ngoài `hello` và `join` phải gọi hàm này trước.
import type { IncomingMessage } from 'node:http';
import type { Db } from '@aidev/adapter-store';
import { DeviceKeySchema } from '@aidev/contracts';
import { type CommandContext, recognizeDevice } from '@aidev/station-board';
import { HttpRefusal } from '../http/replies.ts';

/** Trả người và máy đang gọi, đồng thời ghi lần nối cuối của máy (R26). */
export function authenticate(db: Db, req: Pick<IncomingMessage, 'headers'>, now: number): CommandContext['author'] {
  const key = DeviceKeySchema.safeParse(/^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1]);
  if (!key.success) throw new HttpRefusal('unauthorized');
  const device = recognizeDevice(db, key.data, now);
  if (!device) throw new HttpRefusal('unauthorized');
  if (device === 'revoked') throw new HttpRefusal('revoked');
  return device;
}
