// T-17-40, phần sửa sau review: "Cần sửa" với trạm thật và agent giả (F17 R22, R23, R23b): session mới, PR mới; máy khác thì làm lại từ base.
import { listDevices } from '@aidev/station-board';
import { expect, it } from 'vitest';
import { type Answer, git, NO_AGENT, PR_URL, type Seat, SLOW, team, type Turn } from './agents.ts';

const REASON = 'Nút sai màu';
const PR2 = PR_URL.replace(/1$/, '2');
/** Lần đầu ghi `lần một`, lần sửa ghi `lần hai`: nhìn file là biết agent làm trên bản nào. */
const agent = ({ step, prompt }: Turn): Answer => {
  if (step !== 'code') return {};
  return prompt.includes(REASON) ? { files: { 'hai.txt': 'lần hai\n' } } : { files: { 'mot.txt': 'lần một\n' } };
};

const repoOf = ({ app, projectId }: Seat) => app.engine().services.db.prepare('SELECT path FROM projects WHERE id = ?').get<{ path: string }>(projectId)?.path ?? '';
/** Nhánh đã đẩy lên remote của máy này, trừ `main`: tên → commit cuối. */
const pushed = (b: Seat) => new Map(git(repoOf(b), 'ls-remote', '--heads', 'origin').trim().split('\n')
  .map((line) => line.split('\t')).flatMap(([sha = '', ref = '']) => (ref.endsWith('/main') ? [] : [[ref, sha] as const])));

/** Bình làm xong một thẻ tới PR đầu, rồi An bấm "Cần sửa". */
async function sentBack() {
  const t = await team();
  const b = await t.desk({ agent });
  const id = await t.ready([b]);
  await b.accept();
  const first = await b.start(id);
  expect(await b.approve(first, 'approve')).toBe('succeeded');
  await t.a.sees(id, { state: 'review', prUrl: PR_URL });
  await t.a.run('card.review', { cardId: id, expectedRev: await t.a.rev(id), verdict: 'rework', reason: REASON });
  await b.sees(id, { state: 'ready' });
  return { ...t, b, id };
}

it.skipIf(NO_AGENT)('AC-17-13: "Cần sửa" → phải nhận lại; session mới tách từ commit cuối của lần trước, agent nhận lý do; có PR mới, PR cũ không thêm commit, thẻ ghi PR mới', async () => {
  const { a, b, id } = await sentBack();
  const [[oldBranch, oldTip] = ['', '']] = [...pushed(b)];
  expect([oldTip.length, pushed(b).size]).toEqual([40, 1]);
  expect(await b.refused('card.start', { cardId: id, expectedRev: await b.rev(id) })).toBe('not_accepted');

  const [shown] = await b.accept();
  expect(shown).toMatchObject({ fromBase: false, agentRequest: expect.stringContaining(REASON) as string });
  const second = await b.start(id);
  expect(await b.approve(second, 'approve')).toBe('succeeded');
  await a.sees(id, { state: 'review', prUrl: PR2, rework: [{ reason: REASON, prUrl: PR_URL }] });
  expect(b.sessions()).toBe(2);
  expect(b.turns.at(-1)?.prompt).toContain(shown?.agentRequest);

  const after = pushed(b);
  expect([after.size, after.get(oldBranch)]).toEqual([2, oldTip]);
  const newTip = [...after].find(([ref]) => ref !== oldBranch)?.[1] ?? '';
  // Mọi commit của lần sửa nằm ngay sau commit cuối của lần trước.
  expect(git(repoOf(b), 'merge-base', oldTip, newTip).trim()).toBe(oldTip);
  expect(git(repoOf(b), 'diff', '--name-only', oldTip, newTip).trim()).toBe('hai.txt');
}, 2 * SLOW);

it.skipIf(NO_AGENT)('AC-17-23: "Cần sửa" rồi đổi người phụ trách sang máy không có lần làm trước → màn nhận ghi làm lại từ base; chưa đồng ý thì không có session; đồng ý thì làm từ base, có link PR cũ', async () => {
  const { station, a, b, id, desk } = await sentBack();
  const chi = await desk({ name: 'Chi', agent });
  const assigneeId = listDevices(station.db()).find((d) => d.memberName === 'Chi')?.memberId;
  const { title, request, criteria, workflow, size, mode } = (await a.card(id))?.card ?? {};
  await a.run('card.save', { cardId: id, expectedRev: await a.rev(id), draft: { title, request, criteria, workflow, size, mode, assigneeId } });
  await chi.sees(id, { state: 'ready', assigneeId });

  const start = async () => ({ cardId: id, expectedRev: await chi.rev(id) });
  expect(await chi.refused('card.start', await start())).toBe('not_accepted');
  // Nhận mà không nói đã thấy "làm lại từ base": không tính là đồng ý.
  const { items: [item] } = await chi.app.query<{ items: { cardId: string; contentHash: string; workflow: unknown; fromBase: boolean; agentRequest: string }[] }>('board.acceptPreview', { projectId: chi.projectId });
  expect(item).toMatchObject({ cardId: id, fromBase: true, blocked: null });
  expect(await chi.run('card.accept', { items: [{ cardId: id, contentHash: item?.contentHash, workflow: item?.workflow, fromBase: false }] })).toEqual({ accepted: [], changed: [id] });
  expect(await chi.refused('card.start', await start())).toBe('not_accepted');
  expect([chi.sessions(), chi.turns, (await a.card(id))?.claim]).toEqual([0, [], null]);

  await chi.accept();
  const sessionId = await chi.start(id);
  expect(await chi.stopsAt(sessionId)).toBe('approve');
  const turn = chi.turns.at(-1);
  expect([turn?.prompt.includes(REASON), turn?.prompt.includes(PR_URL)]).toEqual([true, true]);
  expect(git(turn?.cwd ?? '', 'ls-tree', '--name-only', 'HEAD').split('\n')).not.toContain('mot.txt');
  expect(b.sessions()).toBe(1);
}, 2 * SLOW);
