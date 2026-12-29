// T-17-30: session chạy thì thẻ đổi theo (F17 R18, R19, R20, R26, R27; AC-17-11, AC-17-26, AC-17-27), với lõi thật và trạm giả.
import { type Card, type ClaimView, STATION_LIMITS } from '@aidev/contracts';
import { type KernelEnv, kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import { createLinks } from '../src/links.ts';
import { createTrack } from '../src/track.ts';
import { ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

const C = { projectId: LOCAL, cardId: card(1).card.id };
const T0 = '01J00000000000000000000T00';
const S = '01J0000000000000000000000S';
const SHA = 'b'.repeat(40);
const PR = 'https://github.com/a/b/pull/7';
const BRANCH = 'aidev/an/12-ws-1';
const STEPS = [{ id: 'code', uses: 'agent' }, { id: 'test', uses: 'check' }, { id: 'pr', uses: 'git.pr' }];
const WORKSPACE = { path: '/w', branch: BRANCH, baseSha: SHA, baseBranch: 'main', baseRef: 'local' };
const claim = (deviceId: string): ClaimView => ({
  memberId: ID, deviceId, claimedAt: 1, lastSeenAt: 1, lost: false, step: null, waitingApproval: false, branch: null, commit: null, checks: null,
});

/** Ghi trạng thái session như lõi: đổi bảng và phát event trong một transaction. */
function session(env: KernelEnv) {
  env.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 1)').run('h', JSON.stringify({ workflow: { steps: STEPS } }));
  env.db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at, workspace_json) VALUES (?, 1, 'h', 'x', '{}', 'running', 1, 1, ?)")
    .run(S, JSON.stringify(WORKSPACE));
  let runs = 0;
  const tell = () => env.router.services.bus.publish([{ id: 1, ts: 1, type: 'session_state', actor: 'system', sessionId: S, payload: {} } as never]);
  return {
    tell,
    step(id: string, output: unknown = null, sha: string | null = null) {
      env.db.prepare('UPDATE sessions SET current_step_id = ? WHERE id = ?').run(id, S);
      env.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json, head_after, checked_sha) VALUES (?, ?, ?, 1, 1, 'passed', ?, ?, ?)")
        .run(`r${runs++}`, S, id, output === null ? null : JSON.stringify(output), sha, id === 'test' ? sha : null);
      tell();
    },
    state(state: string, over: { reason?: string; waitingFor?: string } = {}) {
      env.db.prepare('UPDATE sessions SET state = ?, state_reason = ?, waiting_for = ? WHERE id = ?').run(state, over.reason ?? null, over.waitingFor ?? null, S);
      tell();
    },
  };
}

async function setup({ mode = 'agent' as Card['mode'] } = {}) {
  const env = kernelEnv();
  const s = await station();
  s.board = board([{ ...card(1, { mode, state: 'doing', rev: 4 }), claim: claim(ID) }]);
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true });
  const run = session(env);
  env.db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) VALUES (?, ?, ?, ?, 1, 1)').run(T0, mode === 'agent' ? S : null, LOCAL, C.cardId);
  await e.until('online');
  await env.call('board.get', { projectId: LOCAL });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });
  const sent = () => s.seen.filter((r) => r.path === '/v1/commands').map((r) => r.body as { name: string; input: Record<string, unknown> });
  const last = async (n: number) => (await vi.waitFor(() => expect(sent()).toHaveLength(n), 8000), sent().at(-1));
  const local = async () => (await env.call('board.get', { projectId: LOCAL })).local[0];
  const push = (over: Partial<Card>, deviceId: string | null) =>
    s.push({ seq: 6, change: { type: 'card', card: { ...card(1, { mode, state: 'doing', rev: 5 }).card, ...over }, claim: deviceId === null ? null : claim(deviceId) } });
  const notices = () => env.published.flatMap((p) => p.events as { type: string; notice?: string }[]).filter((x) => x.type === 'notice').map((x) => x.notice);
  const open = () => env.db.prepare('SELECT count(*) AS n FROM board_link WHERE closed_at IS NULL').get<{ n: number }>()?.n;
  return { s, env, run, sent, last, local, push, notices, open };
}

it('R18, R19: bước đang làm lên thẻ; có PR → gửi "Chờ review" đúng một lần, thôi giữ thẻ', async () => {
  const t = await setup();
  t.run.step('code', null, SHA);
  t.run.tell();
  expect(await t.last(1)).toMatchObject({ name: 'card.progress', input: { cardId: C.cardId, claimToken: T0, step: 'code', branch: BRANCH, commit: SHA, checks: null } });
  t.run.step('pr', { kind: 'pr', url: PR, pushedSha: SHA });
  t.run.state('succeeded');
  expect(await t.last(2)).toEqual(expect.objectContaining({ name: 'card.submit', input: { cardId: C.cardId, claimToken: T0, prUrl: PR, branch: BRANCH, commit: SHA, checks: null } }));
  await vi.waitFor(() => expect(t.open()).toBe(0), { timeout: 10_000 });
  t.run.tell();
  expect(t.sent()).toHaveLength(2);
});

it('AC-17-26: không tự tạo được PR → thẻ ở lại, nhắc dán link; dán link gửi kèm nhánh, commit và kết quả check', async () => {
  const t = await setup();
  expect((await t.local())?.needsPrLink).toBe(false);
  t.run.step('test', null, SHA);
  t.run.step('pr', { kind: 'compare', url: 'https://github.com/a/b/compare/x', pushedSha: SHA });
  expect((await t.last(1))?.name).toBe('card.progress');
  expect((await t.local())?.needsPrLink).toBe(true);
  await t.env.call('board.card.setPrLink', { ...C, prUrl: PR });
  expect(t.sent().at(-1)).toMatchObject({ name: 'card.submit', input: { prUrl: PR, branch: BRANCH, commit: SHA, checks: 'passed' } });
  expect((await t.local())?.needsPrLink).toBe(false);
});

it('AC-17-27: bị từ chối ở bước duyệt → "bị chặn" kèm mã, thẻ vẫn do máy này giữ', async () => {
  const t = await setup();
  t.run.state('failed', { reason: 'approval_rejected' });
  expect(await t.last(1)).toMatchObject({ name: 'card.progress', input: { blocked: 'approval_rejected' } });
  expect(t.open()).toBe(1);
});

it('AC-17-11: người khác trả lại hay huỷ thẻ → hỏi trạm bằng mã giữ, rồi báo người dùng; session vẫn chạy', async () => {
  for (const [over, notice] of [[{ state: 'ready' }, 'claim_expired'], [{ state: 'cancelled' }, 'card_cancelled']] as const) {
    const t = await setup();
    t.s.refuse = 'claim_expired';
    t.push(over, null);
    await vi.waitFor(() => expect(t.notices()).toEqual([notice]), { timeout: 10_000 });
    expect(t.env.events.at(-1)).toMatchObject({ type: 'board_card_released', payload: { ...C, sessionId: S, cause: notice } });
    expect([t.open(), t.sent().length]).toEqual([0, 1]);
    expect(t.env.db.prepare('SELECT state FROM sessions').get()).toEqual({ state: 'running' });
  }
});

it('bản sao cũ hơn lần giữ → trạm vẫn nhận mã giữ, không báo mất thẻ; việc tự làm hỏi bằng tin rỗng', async () => {
  const t = await setup({ mode: 'self' });
  t.push({ state: 'ready' }, null);
  expect((await t.last(1))?.input).toEqual({ cardId: C.cardId, claimToken: T0, step: null, waitingApproval: false, branch: null, commit: null, checks: null, blocked: null });
  await vi.waitFor(() => expect(t.env.db.prepare('SELECT count(*) AS n FROM board_outbox').get()).toEqual({ n: 0 }), { timeout: 10_000 });
  expect([t.notices(), t.open()]).toEqual([[], 1]);
});

it('app tắt trước khi kịp xếp hàng → mở lại thì báo; kết quả đang chờ gửi thì không báo thêm', async () => {
  const t = await setup();
  t.env.db.exec("UPDATE sessions SET state = 'failed', state_reason = 'step_failed'");
  const queued: string[] = [];
  let ending = false;
  const outbox = { enqueue: (name: string, input: { blocked?: string | null }) => void queued.push(`${name} ${input.blocked}`), ending: () => ending };
  const reopen = () => createTrack(t.env.router.services, createLinks(t.env.router.services), outbox as never, () => undefined);
  const track = reopen();
  track.resume();
  track.resume();
  expect(queued).toEqual(['card.progress step_failed']);
  ending = true;
  const next = reopen();
  next.resume();
  expect(queued).toHaveLength(1);
  track.stop();
  next.stop();
});

it('tin trạm không nhận được (tên bước quá dài) → thẻ báo "bị chặn", không đứng im', async () => {
  const t = await setup();
  t.run.step('x'.repeat(STATION_LIMITS.step + 1));
  expect((await t.last(1))?.input).toMatchObject({ step: null, blocked: 'report_invalid' });
});
