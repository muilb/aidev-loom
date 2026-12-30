// Gỡ project đã ghép khỏi app → bản sao bảng và bản nháp kế hoạch của nó cũng mất (F12 R4, F17 R24, R37), trên engine và DB thật.
import { TEST_KEYRING } from '@aidev/kernel/testing';
import { afterEach, expect, it } from 'vitest';
import { type Engine, startEngine, stationKeyChannel } from '../src/index.ts';
import { joinedHome } from './helpers.ts';

const [P, KEPT] = ['01J0000000000000000000000P', '01J0000000000000000000000Q'];
const PLAN = { sprint: { name: 'Sprint 3', goal: '', startsOn: null, endsOn: null }, items: [] };
let engine: Engine | undefined;
afterEach(() => engine?.close());

it('gỡ project → xoá bản sao của nó, giữ của project khác; app tắt ngang trước khi xoá thì lần mở sau xoá', async () => {
  const home = joinedHome();
  const open = () => (engine = startEngine({ aidevHome: home, keyring: TEST_KEYRING, stationKey: stationKeyChannel(null, () => undefined), workflowsDir: null })).services.db;
  let db = open();
  const cache = (id: string) => db.prepare("INSERT INTO board_cache (project_id, epoch, last_seq, board_json, fetched_at) VALUES (?, 'e', 1, '{}', 1)").run(id);
  const plan = (id: string) => db.prepare('INSERT INTO board_plan (project_id, rev, plan_json, updated_at) VALUES (?, 3, ?, 1)').run(id, JSON.stringify(PLAN));
  const planned = () => Promise.all([P, KEPT].map(async (projectId) => ((await engine?.dispatch({ apiVersion: 1, id: 'g', kind: 'query', name: 'board.plan.get', input: { projectId } } as never)) as { output?: { current: unknown } } | undefined)?.output?.current));
  const kept = [null, { rev: 3, plan: PLAN, send: null }];
  const cached = () => db.prepare('SELECT project_id AS id FROM board_cache').all<{ id: string }>().map((r) => r.id);
  for (const id of [P, KEPT]) {
    db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(id, id, `/${id}`);
    cache(id);
    plan(id);
  }
  expect(await engine?.dispatch({ apiVersion: 1, id: 'x', kind: 'command', name: 'project.remove', input: { projectId: P } } as never)).toMatchObject({ ok: true });
  expect([cached(), await planned()]).toEqual([[KEPT], kept]);
  cache(P);
  plan(P);
  engine?.close();
  db = open();
  expect([cached(), await planned()]).toEqual([[KEPT], kept]);
});
