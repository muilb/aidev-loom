// AC-17-17 (phần trạm), F17 R1, R4: mã mời, khoá từng máy, thu hồi.
import type { AddressInfo } from 'node:net';
import type { Db } from '@aidev/adapter-store';
import { JoinOutputSchema, STATION_LIMITS, STATION_PATHS, redactSecrets } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authenticate } from '../../src/access/auth.ts';
import { joinRoute } from '../../src/access/join-route.ts';
import { createInvite, joinStation, listDevices, revokeDevice } from '../../src/access/members.ts';
import { runCommand } from '../../src/board/index.ts';
import { createStationCert } from '../../src/cert/index.ts';
import { createStationServer } from '../../src/http/server.ts';
import { openStationStore } from '../../src/store/index.ts';
import { callStation, errorCode } from '../http/client.ts';

const [MINUTE, DAY] = [60_000, 24 * 60 * 60_000];
let db: Db;
beforeEach(() => void (db = openStationStore(':memory:', 1)));
afterEach(() => db.close());

function invite(name: string, now = 0): string {
  const made = createInvite(db, name, now);
  if ('refused' in made) throw new Error(made.refused);
  return made.code;
}
function join(name: string, deviceName = 'Máy 1', now = 0) {
  const joined = joinStation(db, { code: invite(name, now), deviceName }, now);
  return JoinOutputSchema.parse(joined);
}
const bearer = (key: string) => ({ headers: { authorization: `Bearer ${key}` } });
const names = () => listDevices(db).map((d) => [d.memberName, d.name]);

describe('mã mời', () => {
  it('R1: đổi được đúng một lần, trong 24 giờ; tên thành viên lấy từ mã mời', () => {
    const code = invite('An');
    expect(joinStation(db, { code, deviceName: 'Máy bàn' }, DAY - 1)?.member.name).toBe('An');
    expect(joinStation(db, { code, deviceName: 'Máy khác' }, DAY - 1)).toBeUndefined();
    expect(joinStation(db, { code: invite('Bình'), deviceName: 'Máy bàn' }, DAY)).toBeUndefined();
    expect(names()).toEqual([['An', 'Máy bàn']]);
  });

  it('mời lại cùng tên → thêm một máy cho người đó, mỗi máy một khoá; tên gõ khác cách ghép dấu vẫn là một người', () => {
    const [first, second] = [join('Bình', 'Máy bàn'), join(' Bình '.normalize('NFD'), 'Laptop')];
    expect(second.member).toEqual(first.member);
    expect(second.deviceKey).not.toBe(first.deviceKey);
    expect(names()).toEqual([['Bình', 'Máy bàn'], ['Bình', 'Laptop']]);
  });

  it('tới trần số người hoặc số máy → không tạo mã mời; tính cả mã chưa dùng, không tính máy đã thu hồi', () => {
    for (let i = 0; i < STATION_LIMITS.devices; i++) (i === 0 ? join : invite)('An');
    expect(createInvite(db, 'An', 0)).toEqual({ refused: 'devices_full' });
    revokeDevice(db, listDevices(db)[0]?.id ?? '', 0);
    invite('An');
    for (let i = 1; i < STATION_LIMITS.members; i++) invite(`Người ${i}`);
    expect(createInvite(db, 'Thêm nữa', 0)).toEqual({ refused: 'members_full' });
    expect(createInvite(db, 'Thêm nữa', DAY)).toHaveProperty('code');
    expect(createInvite(db, 'hai\ndòng', DAY)).toEqual({ refused: 'name_invalid' });
  });
});

describe('khoá máy', () => {
  it('R30: DB chỉ có bản băm của khoá và mã mời; bộ che secret nhận ra khoá', () => {
    const code = invite('An');
    const { deviceKey } = join('Bình');
    const stored = JSON.stringify(['invites', 'devices'].map((table) => db.prepare(`SELECT * FROM ${table}`).all()));
    expect(stored).not.toContain(deviceKey);
    expect(stored).not.toContain(code);
    expect(redactSecrets(`lỗi với ${deviceKey}`)).not.toContain(deviceKey);
  });

  it('AC-17-17: khoá đúng → biết người, máy và ghi lần nối cuối; thu hồi → từ chối ngay, máy khác của người đó vẫn dùng được', () => {
    const [desk, laptop] = [join('An', 'Máy bàn'), join('An', 'Laptop')];
    expect(authenticate(db, bearer(desk.deviceKey), 5 * MINUTE)).toEqual({ memberId: desk.member.id, deviceId: desk.deviceId });
    expect(listDevices(db).map((d) => d.lastSeenAt)).toEqual([5 * MINUTE, 0]);
    expect(revokeDevice(db, desk.deviceId, 6 * MINUTE)).toBe(true);
    expect(revokeDevice(db, desk.deviceId, 7 * MINUTE)).toBe(false);
    expect(() => authenticate(db, bearer(desk.deviceKey), 8 * MINUTE)).toThrow(expect.objectContaining({ code: 'revoked' }));
    expect(listDevices(db)[0]).toMatchObject({ lastSeenAt: 5 * MINUTE, revokedAt: 6 * MINUTE });
    expect(authenticate(db, bearer(laptop.deviceKey), 0).deviceId).toBe(laptop.deviceId);
  });

  it('không có khoá, khoá sai dạng, khoá lạ → `unauthorized`', () => {
    for (const headers of [{}, { authorization: 'Bearer x' }, { authorization: `Basic aidst_${'0'.repeat(64)}` }, bearer(`aidst_${'0'.repeat(64)}`).headers]) {
      expect(() => authenticate(db, { headers }, 0)).toThrow(expect.objectContaining({ code: 'unauthorized' }));
    }
  });

  it('R34: máy vào và máy bị thu hồi có một dòng lịch sử ở mỗi project', () => {
    const an = join('An');
    const author = { memberId: an.member.id, deviceId: an.deviceId };
    for (const key of ['WS', 'API']) runCommand({ db, now: 0, author }, 'project.create', { key, name: key, repoUrl: null });
    const binh = join('Bình');
    revokeDevice(db, binh.deviceId, 0);
    const rows = db.prepare("SELECT action, member_id AS member FROM changes WHERE kind = 'members' ORDER BY project_id, seq").all();
    const perProject = [{ action: 'device.join', member: binh.member.id }, { action: 'device.revoke', member: null }];
    expect(rows).toEqual([...perProject, ...perProject]);
  });
});

describe('POST /v1/join', () => {
  it('sai 10 lần trong 15 phút → từ chối cả mã đúng tới hết 15 phút; gửi cùng lúc cũng không lách được', async () => {
    const cert = createStationCert(Date.now());
    let now = 0;
    const live = createStationServer({ cert, name: 'Trạm thử', version: '1', routes: [joinRoute(db, () => now)], onError: () => undefined });
    await new Promise<void>((ready) => live.listen(0, '127.0.0.1', ready));
    const { port } = live.address() as AddressInfo;
    const send = async (code: string) => {
      const { status, json } = await callStation(port, { pinned: cert, path: STATION_PATHS.join, method: 'POST', body: JSON.stringify({ code, deviceName: 'Máy An' }) });
      return status === 200 ? JoinOutputSchema.parse(json).member.name : errorCode(json);
    };
    const wrong = 'Z'.repeat(26);
    expect(await send('ngắn')).toBe('invalid_input');
    const replies = await Promise.all(Array.from({ length: 14 }, () => send(wrong)));
    expect(replies.sort()).toEqual([...Array<string>(10).fill('invite_invalid'), ...Array<string>(4).fill('too_many_attempts')]);
    const code = invite('An');
    now = 15 * MINUTE - 1;
    expect(await send(code)).toBe('too_many_attempts');
    now = 15 * MINUTE;
    expect(await send(code.toLowerCase())).toBe('An');
    live.closeAllConnections();
    await new Promise((done) => live.close(done));
  });
});
