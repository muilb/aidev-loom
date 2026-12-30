// Thành viên và máy của trạm (F17 R1, R4): người giữ trạm tạo mã mời, máy đổi mã lấy khoá riêng, người giữ trạm thu hồi khoá.
import type { Db } from '@aidev/adapter-store';
import { STATION_LIMITS, StationNameSchema } from '@aidev/contracts';
import { type ChangeAuthor, appendChange } from '../store/changes.ts';
import { newId } from '../store/ids.ts';
import { hashSecret, newDeviceKey, newInviteCode } from './secrets.ts';

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

/** Trả lời của `POST /v1/join` (`JoinOutputSchema`). */
export interface JoinOutput {
  member: { id: string; name: string };
  deviceId: string;
  deviceKey: string;
}
export interface Device {
  id: string;
  name: string;
  memberId: string;
  memberName: string;
  createdAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
}

export function listDevices(db: Db): Device[] {
  return db.prepare(`SELECT d.id, d.name, d.member_id AS memberId, m.name AS memberName, d.created_at AS createdAt, d.last_seen_at AS lastSeenAt,
      d.revoked_at AS revokedAt FROM devices d JOIN members m ON m.id = d.member_id ORDER BY m.name, d.created_at`).all<Device>();
}

/** Danh sách thành viên là chung cho mọi project, nên mỗi project có một dòng để app nào đang nghe cũng nhận được. */
function recordMembersChange(db: Db, author: ChangeAuthor, now: number, action: string): void {
  for (const { id } of db.prepare('SELECT id FROM projects').all<{ id: string }>()) {
    appendChange(db, author, now, { kind: 'members', projectId: id, action });
  }
}

export type InviteRefusal = 'name_invalid' | 'members_full' | 'devices_full';

/** Tên đã có thì mã mời thêm một máy cho người đó. Tính cả mã còn hạn, để lúc đổi mã không bao giờ vượt trần. */
export function createInvite(db: Db, name: string, now: number): { code: string; expiresAt: number } | { refused: InviteRefusal } {
  const parsed = StationNameSchema.safeParse(name.normalize('NFC'));
  if (!parsed.success) return { refused: 'name_invalid' };
  const memberName = parsed.data;
  return db.tx(() => {
    const pending = db.prepare('SELECT member_name AS name FROM invites WHERE used_at IS NULL AND expires_at > ?').all<{ name: string }>(now).map((i) => i.name);
    const members = new Set([...db.prepare('SELECT name FROM members').all<{ name: string }>().map((m) => m.name), ...pending, memberName]);
    if (members.size > STATION_LIMITS.members) return { refused: 'members_full' };
    const devices = listDevices(db).filter((d) => d.memberName === memberName && d.revokedAt === null).length + pending.filter((n) => n === memberName).length;
    if (devices >= STATION_LIMITS.devices) return { refused: 'devices_full' };
    const [code, expiresAt] = [newInviteCode(), now + INVITE_TTL_MS];
    db.prepare('INSERT INTO invites (id, code_hash, member_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(newId(now), hashSecret(code), memberName, now, expiresAt);
    return { code, expiresAt };
  });
}

/** Đổi mã mời lấy khoá máy; `undefined` = mã sai, đã dùng hoặc hết hạn. Khoá chỉ có ở kết quả này, trạm không đọc lại được. */
export function joinStation(db: Db, { code, deviceName }: { code: string; deviceName: string }, now: number): JoinOutput | undefined {
  return db.tx(() => {
    const invite = db.prepare('UPDATE invites SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING member_name AS name')
      .get<{ name: string }>(now, hashSecret(code), now);
    if (!invite) return undefined;
    db.prepare('INSERT INTO members (id, name, created_at) VALUES (?, ?, ?) ON CONFLICT (name) DO NOTHING').run(newId(now), invite.name, now);
    const member = db.prepare('SELECT id, name FROM members WHERE name = ?').get<{ id: string; name: string }>(invite.name);
    if (!member) throw new Error('station: không đọc lại được thành viên vừa tạo');
    const [deviceId, deviceKey] = [newId(now), newDeviceKey()];
    db.prepare('INSERT INTO devices (id, member_id, name, key_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(deviceId, member.id, deviceName, hashSecret(deviceKey), now, now);
    recordMembersChange(db, { memberId: member.id, deviceId }, now, 'device.join');
    return { member, deviceId, deviceKey };
  });
}

/** Người và máy của một khoá, đồng thời ghi lần nối cuối của máy (R26). `undefined` = khoá lạ. */
export function recognizeDevice(db: Db, key: string, now: number): { memberId: string; deviceId: string } | 'revoked' | undefined {
  const device = db.prepare('SELECT id AS deviceId, member_id AS memberId, revoked_at AS revokedAt FROM devices WHERE key_hash = ?')
    .get<{ deviceId: string; memberId: string; revokedAt: number | null }>(hashSecret(key));
  if (!device) return undefined;
  if (device.revokedAt !== null) return 'revoked';
  db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, device.deviceId);
  return { memberId: device.memberId, deviceId: device.deviceId };
}

/** Khoá hết hiệu lực ngay (R4). `false` = không có máy này, hoặc đã thu hồi rồi. Thẻ máy đó đang giữ chờ thành viên khác trả lại (R26). */
export function revokeDevice(db: Db, deviceId: string, now: number): boolean {
  return db.tx(() => {
    const { changes } = db.prepare('UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now, deviceId);
    if (changes > 0) recordMembersChange(db, { memberId: null, deviceId: null }, now, 'device.revoke');
    return changes > 0;
  });
}
