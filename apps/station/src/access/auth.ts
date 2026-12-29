// Xác thực khoá máy ở `Authorization: Bearer` (F17 R1, R4). Mọi đường ngoài `hello` và `join` phải gọi hàm này trước.
import type { IncomingMessage } from 'node:http';
import type { Db } from '@aidev/adapter-store';
import { DeviceKeySchema } from '@aidev/contracts';
import type { CommandContext } from '../board/index.ts';
import { HttpRefusal } from '../http/replies.ts';
import { hashSecret } from './secrets.ts';

/** Trả người và máy đang gọi, đồng thời ghi lần nối cuối của máy (R26). */
export function authenticate(db: Db, req: Pick<IncomingMessage, 'headers'>, now: number): CommandContext['author'] {
  const key = DeviceKeySchema.safeParse(/^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1]);
  if (!key.success) throw new HttpRefusal('unauthorized');
  const device = db.prepare('SELECT id AS deviceId, member_id AS memberId, revoked_at AS revokedAt FROM devices WHERE key_hash = ?')
    .get<{ deviceId: string; memberId: string; revokedAt: number | null }>(hashSecret(key.data));
  if (!device) throw new HttpRefusal('unauthorized');
  if (device.revokedAt !== null) throw new HttpRefusal('revoked');
  db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, device.deviceId);
  return { memberId: device.memberId, deviceId: device.deviceId };
}
