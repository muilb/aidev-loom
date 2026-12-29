// T-17-24, phần nối trạm: hai app thật và một trạm thật (F17 R1 – R4; AC-17-17, AC-17-21, AC-17-24).
import { expect, it } from 'vitest';
import { listDevices, revokeDevice } from '../../src/access/members.ts';
import { newId } from '../../src/store/ids.ts';
import { type App, type Station, openApp, openStation } from './office.ts';

interface Projects {
  items: { id: string }[];
  linkedId: string | null;
  suggestedId: string | null;
}

async function twoApps(): Promise<{ station: Station; an: App; binh: App }> {
  const station = await openStation();
  const [an, binh] = [openApp('An'), openApp('Bình')];
  await an.join(station);
  await binh.join(station);
  return { station, an, binh };
}
/** Project có sẵn trên trạm, như do một thành viên khác tạo. */
function stationProject(station: Station, key: string, repoUrl: string | null): string {
  const id = newId(station.now());
  station.db().prepare('INSERT INTO projects VALUES (?, ?, ?, ?, ?)').run(id, key, key, repoUrl, station.now());
  return id;
}

it('mời hai người: xem dấu rồi xác nhận, chưa gửi gì trước đó; mã mời dùng một lần; mở lại app vẫn nối', async () => {
  const station = await openStation();
  const [an, binh] = [openApp('An'), openApp('Bình')];
  const code = station.invite('An');
  expect(await an.refused('command', 'board.join', { code, deviceName: 'Máy An' })).toBe('cert_not_confirmed');
  expect(await an.command('board.probe', { address: station.address })).toEqual({ fingerprint: station.fingerprint(), known: 'none' });
  expect(await an.refused('command', 'board.confirmCert', { address: station.address, fingerprint: 'a'.repeat(64) })).toBe('cert_changed');
  await an.command('board.confirmCert', { address: station.address, fingerprint: station.fingerprint() });
  expect(station.requests).toEqual([]);

  expect(await an.command('board.join', { code, deviceName: 'Máy An' })).toMatchObject({ member: { name: 'An' } });
  await binh.command('board.confirmCert', { address: station.address, fingerprint: station.fingerprint() });
  expect(await binh.refused('command', 'board.join', { code, deviceName: 'Máy Bình' })).toBe('invite_invalid');
  await binh.join(station);
  expect(listDevices(station.db()).map((d) => [d.memberName, d.name])).toEqual([['An', 'Máy An'], ['Bình', 'Máy Bình']]);

  an.restart();
  await an.untilConnection('online');
  expect([...station.errors, ...an.errors, ...binh.errors]).toEqual([]);
});

it('AC-17-21: trạm đổi chứng chỉ → không app nào gửi gì; xác nhận dấu mới thì nối lại, không cần mã mời', async () => {
  const { station, an, binh } = await twoApps();
  const keyBefore = an.key();
  await station.renewCert();
  station.requests.length = 0;
  for (const app of [an, binh]) {
    const projectId = app.addProject('web', null);
    expect(await app.refused('query', 'board.projects', { projectId })).toBe('cert_changed');
    await app.untilConnection('cert_changed');
  }
  an.restart();
  await an.untilConnection('cert_changed');
  expect(await an.command('board.probe', { address: station.address })).toEqual({ fingerprint: station.fingerprint(), known: 'different' });
  expect(station.requests).toEqual([]);

  await an.command('board.confirmCert', { address: station.address, fingerprint: station.fingerprint() });
  await an.untilConnection('online');
  expect(an.key()).toBe(keyBefore);
  expect(station.requests.filter((r) => r.startsWith('POST'))).toEqual([]);
  await binh.untilConnection('cert_changed');
});

it('AC-17-17: thu hồi máy của An → An không đọc hay ghi được nữa, khoá bị xoá; Bình vẫn dùng; An vào lại bằng mã mời mới', async () => {
  const { station, an, binh } = await twoApps();
  stationProject(station, 'WEB', null);
  const [ofAn, ofBinh] = [an, binh].map((app) => app.addProject('web', null));
  const device = listDevices(station.db()).find((d) => d.memberName === 'An');
  revokeDevice(station.db(), device?.id ?? '', station.now());

  expect(await an.refused('query', 'board.projects', { projectId: ofAn })).toBe('not_joined');
  await an.untilConnection('revoked');
  expect(an.key()).toBeNull();
  station.requests.length = 0;
  expect(await an.refused('query', 'board.projects', { projectId: ofAn })).toBe('not_joined');
  expect(station.requests).toEqual([]);
  expect((await binh.query<Projects>('board.projects', { projectId: ofBinh })).items).toHaveLength(1);

  an.restart();
  await an.untilConnection('revoked');
  await an.command('board.join', { code: station.invite('An'), deviceName: 'Máy An' });
  await an.untilConnection('online');
  expect((await an.query<Projects>('board.projects', { projectId: ofAn })).items).toHaveLength(1);
});

it('AC-17-24: cùng địa chỉ repo → gợi ý đúng project và chưa ghép; không gửi gì về project trên máy', async () => {
  const { station, an, binh } = await twoApps();
  const web = stationProject(station, 'WEB', 'https://git.example.test/nhom/web-shop.git');
  stationProject(station, 'API', 'https://git.example.test/nhom/api.git');
  const same = an.addProject('may-an', 'git@git.example.test:nhom/web-shop.git');
  const other = binh.addProject('du-an-rieng', 'https://git.example.test/rieng/bi-mat.git');
  station.requests.length = 0;

  expect(await an.query('board.projects', { projectId: same })).toMatchObject({ items: [{}, { id: web }], linkedId: null, suggestedId: web });
  expect(await binh.query('board.projects', { projectId: other })).toMatchObject({ linkedId: null, suggestedId: null });
  an.restart();
  expect(await an.query('board.projects', { projectId: same })).toMatchObject({ linkedId: null, suggestedId: web });
  expect(new Set(station.requests)).toEqual(new Set(['GET /v1/hello', 'GET /v1/projects']));
});
