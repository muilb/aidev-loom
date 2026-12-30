// Lập sprint (F17 R36, R37; AC-17-46 phần engine; T-17-77): bản nháp ở máy này, không gửi gì tới trạm.
import type { SprintPlan } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it } from 'vitest';
import { CODE, ID, JOINED, KEY, LOCAL, engine, reason, station } from './setup.ts';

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

/** Ngắt nối, hoặc trạm thu hồi khoá. */
const drop = {
  'ngắt nối': (t: Awaited<ReturnType<typeof setup>>) => t.env.call('board.leave', { confirmed: true }),
  async 'khoá bị thu hồi'(t: Awaited<ReturnType<typeof setup>>) {
    t.s.refuse = 'revoked';
    await t.env.callError('board.projects', { projectId: LOCAL });
    await t.e.until('revoked');
    t.s.refuse = null;
  },
};
const rejoin = async (t: Awaited<ReturnType<typeof setup>>, s: Awaited<ReturnType<typeof station>>) => {
  const { fingerprint } = await t.env.call('board.probe', { address: s.address });
  await t.env.call('board.confirmCert', { address: s.address, fingerprint });
  await t.env.call('board.join', { code: CODE, deviceName: 'Máy A' });
};

it.each(['ngắt nối', 'khoá bị thu hồi'] as const)('R37: %s → bản nháp còn; nối lại đúng người, đúng trạm → vẫn còn, soạn tiếp được', async (how) => {
  const t = await setup();
  await t.save();
  await drop[how](t);
  expect((await t.current())?.plan).toEqual(plan);
  await rejoin(t, t.s);
  expect(await t.current()).toEqual({ rev: 1, plan, send: null });
  expect((await t.env.call('board.plan.save', { projectId: LOCAL, planRev: 1, plan })).rev).toBe(2);
});

it.each([['người khác', 'ngắt nối'], ['người khác', 'khoá bị thu hồi'], ['trạm khác', 'ngắt nối'], ['trạm khác', 'khoá bị thu hồi']] as const)(
  'R37: nối lại với %s sau khi %s → bản nháp của lần nối trước mất, project vẫn ghép', async (who, how) => {
    const t = await setup();
    await t.save();
    await drop[how](t);
    const next = who === 'trạm khác' ? await station() : t.s;
    // Trạm nào cũng tự đặt mã thành viên, nên trạm khác thì mã khác.
    next.memberId = OTHER;
    next.projects = t.s.projects;
    await rejoin(t, next);
    expect(await t.current()).toBeNull();
    expect((await t.env.call('board.projects', { projectId: LOCAL })).linkedId).toBe(ID);
    // Bản nháp soạn sau khi nối thuộc về người mới.
    await t.save();
    await drop['ngắt nối'](t);
    await rejoin(t, next);
    expect((await t.current())?.plan).toEqual(plan);
  },
);
