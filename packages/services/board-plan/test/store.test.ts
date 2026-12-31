// Kho bản nháp kế hoạch sprint (F17 R37; T-17-77).
import type { ApiFailure, PlanSend, SprintPlan } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { afterEach, expect, it } from 'vitest';
import { createPlanStore } from '../src/index.ts';

const [P, Q] = ['01J0000000000000000000000P', '01J0000000000000000000000Q'];
const [A, B] = ['01J0000000000000000000000A', '01J0000000000000000000000B'];
const plan = (...cards: string[]): SprintPlan => ({
  sprint: { name: 'Sprint 3', goal: '', startsOn: null, endsOn: null }, items: cards.map((cardId) => ({ cardId, rev: 2, assigneeId: null, size: 'S' })),
});
const closes: (() => void)[] = [];
afterEach(() => closes.splice(0).forEach((c) => c()));

function setup() {
  const env = kernelEnv();
  closes.push(() => env.close());
  // Như migration 012; package dịch vụ không import adapters/store.
  env.db.exec('CREATE TABLE board_plan (project_id TEXT PRIMARY KEY, rev INTEGER NOT NULL, plan_json TEXT, send_json TEXT, updated_at INTEGER NOT NULL, member_id TEXT)');
  const who = { member: A as string | null };
  const store = createPlanStore({ db: env.db, now: () => 7, member: () => who.member });
  const send = (projectId: string, view: PlanSend) => env.db.prepare('UPDATE board_plan SET send_json = ? WHERE project_id = ?').run(JSON.stringify({ view, commands: [] }), projectId);
  return { env, store, send, who };
}
const reason = (run: () => unknown): string | undefined => {
  try {
    run();
  } catch (err) {
    return (err as ApiFailure).error.reason;
  }
  return undefined;
};

it('chưa soạn → null; lưu rồi đọc lại đúng từng mục và thứ tự, mỗi project một bản', () => {
  const { store } = setup();
  expect(store.get(P)).toBeNull();
  expect(store.save(P, 0, plan(B, A))).toEqual({ rev: 1, plan: plan(B, A), send: null });
  expect(store.save(P, 1, plan(A, B)).rev).toBe(2);
  expect([store.get(P), store.get(Q)]).toEqual([{ rev: 2, plan: plan(A, B), send: null }, null]);
});

it('cửa sổ khác vừa lưu hoặc vừa bỏ bản nháp → plan_changed, bản đang có còn nguyên', () => {
  const { store } = setup();
  store.save(P, 0, plan(A));
  expect([reason(() => store.save(P, 0, plan(B))), reason(() => store.discard(P, 0))]).toEqual(['plan_changed', 'plan_changed']);
  expect(store.get(P)?.plan).toEqual(plan(A));
  store.discard(P, 1);
  expect(store.get(P)).toBeNull();
  expect(reason(() => store.save(P, 1, plan(A)))).toBe('plan_changed');
  // Bản soạn lại sau khi bỏ không được trùng số với bản cũ, kẻo cửa sổ còn giữ bản cũ ghi đè lên.
  expect(store.save(P, 0, plan(B)).rev).toBeGreaterThan(1);
  expect(reason(() => store.save(P, 1, plan(A)))).toBe('plan_changed');
});

it('bỏ bản nháp → không còn chữ nào của kế hoạch trên đĩa; chưa soạn mà bỏ thì không sao', () => {
  const { env, store } = setup();
  store.discard(P, 0);
  store.save(P, 0, plan(A));
  store.discard(P, 1);
  expect(env.db.prepare('SELECT plan_json AS plan, send_json AS send FROM board_plan').all()).toEqual([{ plan: null, send: null }]);
});

it('đang đưa đi → không sửa, không bỏ được; đang dừng thì sửa được và lần đưa đi còn nguyên', () => {
  const { store, send } = setup();
  store.save(P, 0, plan(A));
  const view: PlanSend = { state: 'sending', sprintId: null, items: [] };
  send(P, view);
  expect(store.get(P)?.send).toEqual(view);
  expect([reason(() => store.save(P, 1, plan(B))), reason(() => store.discard(P, 1))]).toEqual(['plan_sending', 'plan_sending']);
  send(P, { ...view, state: 'stopped', reason: 'station_offline' });
  expect(store.save(P, 1, plan(B))).toEqual({ rev: 2, plan: plan(B), send: { ...view, state: 'stopped', reason: 'station_offline' } });
});

it('bản lưu không đọc được → coi như chưa soạn, soạn mới được', () => {
  const { env, store } = setup();
  for (const broken of ['{}', '{hỏng']) {
    env.db.prepare('INSERT OR REPLACE INTO board_plan VALUES (?, 4, ?, NULL, 1, NULL)').run(P, broken);
    expect(store.get(P)).toBeNull();
    expect(store.save(P, 0, plan(A)).rev).toBe(5);
  }
});

it('quên một project, hoặc mọi project không còn trong app', () => {
  const { store } = setup();
  store.save(P, 0, plan(A));
  store.save(Q, 0, plan(B));
  store.forget(P);
  expect([store.get(P), store.get(Q)?.rev]).toEqual([null, 1]);
  store.prune((id) => id !== Q);
  expect(store.get(Q)).toBeNull();
});

it('nối lại: chỉ giữ bản nháp của đúng người đó; sửa lúc đang ngắt nối thì vẫn là của người cũ', () => {
  const { store, who } = setup();
  store.save(P, 0, plan(A));
  who.member = null;
  store.save(P, 1, plan(B));
  who.member = B;
  store.save(Q, 0, plan(B));
  store.keepOf(A);
  expect([store.get(P)?.plan, store.get(Q)]).toEqual([plan(B), null]);
  store.keepOf(B);
  expect(store.get(P)).toBeNull();
});

it('R41: nối lại đúng người khi lần đưa đi còn dở → lý do dừng là vừa nối lại, mã lệnh cũ còn nguyên; lần đã xong thì không đổi', () => {
  const { env, store } = setup();
  const sent = (state: PlanSend['state'], steps: unknown[]) => ({ view: { state, reason: 'station_offline', sprintId: null, items: [] }, into: { sprint: 'new' }, planned: [], steps });
  const left = [{ id: 'ma-cu', item: A, command: { name: 'card.move' } }];
  const put = (projectId: string, json: unknown) => (store.save(projectId, 0, plan(A)), env.db.prepare('UPDATE board_plan SET send_json = ? WHERE project_id = ?').run(JSON.stringify(json), projectId));
  put(P, sent('stopped', left));
  put(Q, sent('finished', []));
  store.keepOf(A);
  expect(store.full(P)?.sent).toEqual({ ...sent('stopped', left), view: { state: 'stopped', reason: 'not_joined', sprintId: null, items: [] } });
  expect(store.get(Q)?.send?.reason).toBe('station_offline');
});
