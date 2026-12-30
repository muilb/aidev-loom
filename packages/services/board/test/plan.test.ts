// Lập sprint (F17 R36, R37; AC-17-46 phần engine; T-17-77): bản nháp ở máy này, không gửi gì tới trạm.
import type { SprintPlan } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it } from 'vitest';
import { ID, JOINED, KEY, LOCAL, engine, reason, station } from './setup.ts';

const OTHER = '01J0000000000000000000000C';
const items = Array.from({ length: 9 }, (_, n) => ({ cardId: `01J0000000000000000000010${n}`, rev: 1, assigneeId: n < 5 ? ID : null, size: null })).reverse();
const plan: SprintPlan = { sprint: { name: 'Sprint 3', goal: 'Xong đăng nhập', startsOn: '2027-01-04', endsOn: null }, items };

async function setup(linked: string | null = ID) {
  const s = await station();
  s.projects = [ID, OTHER].map((id) => ({ id, key: 'WS', name: 'web-shop', repoUrl: null }));
  let linkedId = linked;
  const env = kernelEnv();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, {
    get: (id) => (id === LOCAL ? { remote: null, linkedId } : undefined), link: (_id, next) => ((linkedId = next), true),
  });
  await e.until('online');
  const save = () => env.call('board.plan.save', { projectId: LOCAL, planRev: 0, plan });
  const current = async () => (await env.call('board.plan.get', { projectId: LOCAL })).current;
  const link = (target: { stationProjectId: string } | null) => env.call('board.linkProject', { projectId: LOCAL, target });
  return { s, e, env, save, current, link };
}

it('AC-17-46: soạn 9 thẻ → đọc lại còn nguyên người và thứ tự; trạm không nhận lệnh nào, không ghi event nào', async () => {
  const t = await setup();
  const told = t.env.events.length;
  expect(await t.current()).toBeNull();
  await t.save();
  expect(await t.current()).toEqual({ rev: 1, plan, send: null });
  expect([t.s.seen.filter((r) => r.path === '/v1/commands').length, t.env.events.length]).toEqual([0, told]);
  await t.env.call('board.plan.discard', { projectId: LOCAL, planRev: 1, confirmed: true });
  expect(await t.current()).toBeNull();
});

it('project chưa ghép → project_not_linked, không lưu', async () => {
  const t = await setup(null);
  expect(await reason(t.e, 'board.plan.save', { projectId: LOCAL, planRev: 0, plan })).toBe('project_not_linked');
  expect(await t.current()).toBeNull();
});

it('R37: ghép lại đúng project đó → còn bản nháp; bỏ ghép hoặc ghép sang project khác → mất', async () => {
  const t = await setup();
  await t.save();
  await t.link({ stationProjectId: ID });
  expect((await t.current())?.plan).toEqual(plan);
  await t.link({ stationProjectId: OTHER });
  expect(await t.current()).toBeNull();
  await t.save();
  await t.link(null);
  expect(await t.current()).toBeNull();
});

it('ngắt trạm → bản nháp còn: chưa có gì được gửi, và nối lại cùng project thì soạn tiếp', async () => {
  const t = await setup();
  await t.save();
  await t.env.call('board.leave', { confirmed: true });
  expect((await t.current())?.plan).toEqual(plan);
});
