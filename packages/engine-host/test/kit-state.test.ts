// T-05-55 trên engine thật + git thật (F05 R14, AC-05-32): nhớ danh sách kit qua các lần mở app, báo file của kit đã đổi, dọn cùng chat.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiError, apiEndpoint, type AuditKeyring, type WorkflowKitProgress, type WorkflowKitState } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createKitStore } from '@aidev/service-repo-outline';
import { afterEach, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const CHAT = '01J0000000000000000000CHAT';
const RUN = '01J00000000000000000000RVN';
const REF = { sessionId: CHAT, stepRunId: RUN, turn: 1 };
const FILES = ['.claude/commands/a.md', '.claude/commands/b.md'];
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=An', '-c', 'user.email=an@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const commit = (work: string, files: Record<string, string | null>) => {
  for (const [f, body] of Object.entries(files)) {
    const file = path.join(work, f);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (body === null) fs.rmSync(file);
    else fs.writeFileSync(file, body);
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'c');
};

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot() {
  const work = tempHome('aidev clone ');
  git(work, 'init', '-q', '-b', 'main');
  commit(work, { [FILES[0] as string]: '# A\n', [FILES[1] as string]: '# B\n', 'deploy/.ssh/khoa.md': '# khoá\n' });
  const home = tempHome();
  const dbFile = path.join(tempHome(), 'aidev.db');
  let seq = 0;
  const open = (): Engine => {
    const started = startEngine({ aidevHome: home, keyring: RING, dbFile, providers: createProviderRegistry(), git: defaultEngineGit(home, () => {}), onError: () => {} });
    engines.push(started);
    return started;
  };
  let engine = open();
  const send = async (kind: 'query' | 'command', name: string, input: unknown): Promise<unknown> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: ApiError };
    if (!r.ok) return `${r.error?.code}/${String(r.error?.details?.['reason'] ?? r.error?.reason ?? '')}`;
    return apiEndpoint(name)?.output.parse(r.output);
  };
  const { project } = (await send('command', 'project.register', { path: work })) as { project: { id: string } };
  const { db } = engine.services;
  db.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1);
    INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('${CHAT}', 1, '${project.id}', 'h', 'chat', '{}', 'succeeded', 1, 1)`);
  const kits = async () => ((await send('query', 'workflow.kitStates', { sessionId: CHAT })) as { kits: WorkflowKitState[] }).kits;
  return {
    work, send, kits,
    services: () => engine.services,
    start: (o: object = {}) => send('command', 'workflow.kitStart', { ...REF, files: FILES, items: ['m1', 'm2', 'm3', 'm4', 'm5'], ...o }),
    mark: (item: WorkflowKitProgress) => send('command', 'workflow.kitMark', { ...REF, item }) as Promise<{ kit: WorkflowKitState }>,
    restart: () => {
      engine.close();
      engine = open();
    },
  };
}
const brief = ({ items }: WorkflowKitState) => items.map((i) => (i.savedAs === undefined ? i.state : `${i.state}:${i.savedAs}`));

it('AC-05-32: kit năm mục, đã lưu hai, tắt app rồi mở lại → hai mục "đã lưu", còn lại làm tiếp được', async () => {
  const t = await boot();
  await t.start();
  await t.mark({ id: 'm1', state: 'saved', savedAs: 'm1' });
  await t.mark({ id: 'm3', state: 'draft' });
  await t.mark({ id: 'm3', state: 'saved', savedAs: 'ten-khac' });
  await t.mark({ id: 'm4', state: 'skipped' });
  t.restart();
  const [kit, ...more] = await t.kits();
  expect([kit && brief(kit), kit?.changed, more]).toEqual([['saved:m1', 'todo', 'saved:ten-khac', 'skipped', 'todo'], [], []]);
  expect(brief((await t.mark({ id: 'm2', state: 'draft' })).kit)[1]).toBe('draft');
});

it('AC-05-32: sửa một file của kit → báo đúng file đó khi đã commit, mục đã lưu giữ nguyên; chọn làm tiếp thì thôi báo', async () => {
  const t = await boot();
  await t.start();
  await t.mark({ id: 'm1', state: 'saved', savedAs: 'm1' });
  fs.writeFileSync(path.join(t.work, FILES[0] as string), '# A sửa\n');
  expect((await t.kits())[0]?.changed).toEqual([]);
  commit(t.work, { [FILES[0] as string]: '# A sửa\n', [FILES[1] as string]: null });
  const [kit] = await t.kits();
  expect([kit?.changed, kit && brief(kit)[0]]).toEqual([[{ path: FILES[0], now: 'changed' }, { path: FILES[1], now: 'missing' }], 'saved:m1']);
  const after = (await t.send('command', 'workflow.kitContinue', REF)) as { kit: WorkflowKitState };
  expect([after.kit.changed, brief(after.kit)[0]]).toEqual([[], 'saved:m1']);
  commit(t.work, { [FILES[1] as string]: '# B\n' });
  expect((await t.kits())[0]?.changed).toEqual([]);
});

it('mở lại chat gọi "bắt đầu" lần nữa → giữ việc đã làm; mục đã lưu không quay lại được; đọc lại kit thì có danh sách mới bên cạnh', async () => {
  const t = await boot();
  await t.start();
  await t.mark({ id: 'm1', state: 'saved', savedAs: 'm1' });
  expect(brief(((await t.start()) as { kit: WorkflowKitState }).kit)[0]).toBe('saved:m1');
  expect(brief((await t.mark({ id: 'm1', state: 'todo' })).kit)[0]).toBe('saved:m1');
  // Lưu lại dưới tên khác, sau khi workflow cũ bị xoá.
  expect(brief((await t.mark({ id: 'm1', state: 'saved', savedAs: 'ten-moi' })).kit)[0]).toBe('saved:ten-moi');
  await t.start({ turn: 2, items: ['moi'] });
  expect((await t.kits()).map((k) => [k.ref.turn, k.items.length])).toEqual([[1, 5], [2, 1]]);
});

it('kit đính kèm không có file trong repo → vẫn nhớ, không bao giờ báo đã đổi', async () => {
  const t = await boot();
  await t.start({ files: [] });
  commit(t.work, { [FILES[0] as string]: 'x' });
  expect((await t.kits())[0]?.changed).toEqual([]);
});

it('file không có ở commit cấu hình hay có tên nhạy cảm → không nhớ gì; chat, danh sách, mục không có → not_found; thiếu tên đã lưu → từ chối', async () => {
  const t = await boot();
  expect([await t.start({ files: ['docs/khong-co.md'] }), await t.start({ files: ['deploy/.ssh/khoa.md'] }), await t.kits()]).toEqual(['conflict/kit_changed', 'conflict/kit_changed', []]);
  expect(await t.start({ sessionId: RUN })).toMatch(/^not_found/);
  expect(await t.mark({ id: 'm1', state: 'todo' })).toMatch(/^not_found/);
  await t.start();
  expect(await t.mark({ id: 'la', state: 'todo' })).toMatch(/^not_found/);
  expect(await t.mark({ id: 'm1', state: 'saved' })).toMatch(/^invalid_input/);
});

it('không đọc được repo → vẫn trả phần đã làm, nói chưa biết file nào đổi', async () => {
  const t = await boot();
  await t.start();
  fs.renameSync(t.work, `${t.work}-khac`);
  const [kit] = await t.kits();
  expect([kit?.changed, kit?.items.length]).toEqual([null, 5]);
});

it('F13 R9: dọn transcript của chat thì trạng thái kit đi theo', async () => {
  const t = await boot();
  await t.start();
  createKitStore(t.services()).forget('01J0000000000000000000KHAC');
  expect(await t.kits()).toHaveLength(1);
  createKitStore(t.services()).forget(CHAT);
  expect(await t.kits()).toEqual([]);
});
