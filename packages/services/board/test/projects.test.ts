// T-17-16: ghép project trên máy với project trên trạm (F17 R3, R30; AC-17-24 phần engine).
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it } from 'vitest';
import { repoKey, stationRepoUrl } from '../src/repo-url.ts';
import { ID, JOINED, KEY, LOCAL, engine, reason, station } from './setup.ts';

const OTHER = '01J0000000000000000000000C';
const project = (id: string, repoUrl: string | null) => ({ id, key: 'WS', name: 'web-shop', repoUrl });

async function setup(remote: string | null = 'https://github.com/a/web.git') {
  const s = await station();
  let linkedId: string | null = null;
  let gone = false;
  const env = kernelEnv();
  const link = (_id: string, next: string | null): boolean => (gone ? false : ((linkedId = next), true));
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: (id) => (id === LOCAL ? { remote, linkedId } : undefined), link });
  await e.until('online');
  env.db.exec(`INSERT INTO board_cache (project_id) VALUES ('${LOCAL}'), ('${OTHER}')`);
  const list = () => env.call('board.projects', { projectId: LOCAL });
  const sent = () => s.seen.filter((r) => r.path === '/v1/commands').map((r) => r.body as { name: string; input: unknown });
  const cached = () => env.db.prepare('SELECT project_id AS id FROM board_cache').all<{ id: string }>().map((r) => r.id);
  return { s, e, env, list, sent, cached, linked: () => linkedId, remove: () => void (gone = true) };
}

it('AC-17-24: cùng địa chỉ repo → chỉ gợi ý, chưa ghép và chưa gửi gì; xác nhận → ghép, ghi audit, không gợi ý nữa', async () => {
  const t = await setup();
  t.s.projects = [project(OTHER, 'https://github.com/a/khac'), project(ID, 'git@github.com:a/web.git')];
  expect(await t.list()).toMatchObject({ linkedId: null, suggestedId: ID });
  expect([t.linked(), t.sent()]).toEqual([null, []]);
  await t.env.call('board.linkProject', { projectId: LOCAL, target: { stationProjectId: ID } });
  expect(await t.list()).toMatchObject({ linkedId: ID, suggestedId: null });
  expect(t.env.events.at(-1)?.payload).toEqual({ change: 'project_linked', projectId: LOCAL, stationProjectId: ID });
  expect(t.cached()).toEqual([OTHER]);
  expect(t.env.published.at(-1)).toEqual({ topic: 'board', events: [{ type: 'changed', projectId: LOCAL, cardId: null }] });
});

it('hai project cùng địa chỉ → không đoán; mã đã ghép không có trên trạm → coi như chưa ghép; ghép mã lạ bị từ chối', async () => {
  const t = await setup();
  t.s.projects = [project(OTHER, 'https://github.com/a/web'), project(ID, 'https://github.com/a/web')];
  expect((await t.list()).suggestedId).toBeNull();
  await t.env.call('board.linkProject', { projectId: LOCAL, target: { stationProjectId: ID } });
  t.s.projects = [project(OTHER, null)];
  expect(await t.list()).toMatchObject({ linkedId: null, suggestedId: null });
  expect(await reason(t.e, 'board.linkProject', { projectId: LOCAL, target: { stationProjectId: ID } })).toBe('station_project_not_found');
});

it('tạo mới → gửi ký hiệu, tên đã che khoá và địa chỉ repo rồi ghép; bỏ ghép không gọi trạm', async () => {
  const t = await setup('ssh://an:mat-khau@git.local:22/a/web.git?x=1');
  await t.env.call('board.linkProject', { projectId: LOCAL, target: { newKey: 'WS', name: `web ${KEY}` } });
  expect(t.sent()).toMatchObject([{ name: 'project.create', input: { key: 'WS', name: 'web [REDACTED]', repoUrl: 'ssh://git@git.local:22/a/web.git' } }]);
  expect(t.linked()).toBe(ID);
  const asked = t.s.seen.length;
  await t.env.call('board.linkProject', { projectId: LOCAL, target: null });
  expect([t.linked(), t.s.seen.length, t.env.events.at(-1)?.payload]).toEqual([null, asked, { change: 'project_unlinked', projectId: LOCAL }]);
});

it('project bị gỡ khỏi app trong lúc chờ trạm → báo không còn project, không ghi audit, không xoá bản sao', async () => {
  const t = await setup();
  t.s.projects = [project(ID, null)];
  t.remove();
  expect(await reason(t.e, 'board.linkProject', { projectId: LOCAL, target: { stationProjectId: ID } })).toBe('project_not_found');
  expect([t.env.events, t.cached()]).toEqual([[], [LOCAL, OTHER]]);
});

it('chưa tham gia trạm, hoặc trạm từ chối tạo → báo đúng lý do, không ghép', async () => {
  const off = engine({}, null, kernelEnv(), { get: () => ({ remote: null, linkedId: null }), link: () => true });
  expect(await reason(off, 'board.projects', { projectId: LOCAL })).toBe('not_joined');
  const t = await setup();
  t.s.refuse = 'project_exists';
  expect(await reason(t.e, 'board.linkProject', { projectId: LOCAL, target: { newKey: 'WS', name: 'web' } })).toBe('project_exists');
  t.s.refuse = 'limit_reached';
  expect(await reason(t.e, 'board.linkProject', { projectId: LOCAL, target: { newKey: 'WS', name: 'web' } })).toBe('limit_reached');
  expect(t.linked()).toBeNull();
});

it('địa chỉ repo: cùng repo viết khác cách → cùng khoá; đường dẫn trên máy không so và không gửi', () => {
  const same = ['https://github.com/A/web.git', 'https://github.com/a/web/', 'git@github.com:a/web.git', 'ssh://git@github.com:22/a/web', 'https://an:pw@github.com/a/web'];
  expect(new Set(same.map(repoKey))).toEqual(new Set(['github.com/a/web']));
  for (const local of ['C:\\Users\\an\\web', 'C:/Users/an/web', '/home/an/web', 'file:///home/an/web', '\\\\may\\web', '../web']) expect([repoKey(local), stationRepoUrl(local)], local).toEqual([null, null]);
  expect(['an@host:a/b', 'https://token@github.com/a/b?x=y'].map(stationRepoUrl)).toEqual(['git@host:a/b', 'https://github.com/a/b']);
});
