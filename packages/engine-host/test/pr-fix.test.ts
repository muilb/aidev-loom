// Giao agent sửa theo góp ý (F10 R8b, R14, INV-10; T-10-39): bốn điều kiện, góp ý đã đổi, một session sửa mỗi PR.
import { type ApiInput, type ApiOutput, PR_FIX_ANSWER_MAX, PR_PUSH_BLOCKS, prFeedbackRequest, type PrFeedbackItem, prFeedbackHashInput, type PrReading } from '@aidev/contracts';
import { readSnapshotBrief, requireSessionRow, toDetail } from '@aidev/kernel';
import { type Harness, harness } from '@aidev/kernel/testing';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { PrRead } from '@aidev/service-pr-feedback';
import type { PrFixInput } from '@aidev/service-pr-fix';
import type { ReworkPort } from '@aidev/service-board';
import { connectPrFeedback } from '../src/pr-feedback.ts';

let env: Harness;
afterEach(() => env.db.close());

const id = (c: string): string => `01J${c.padStart(23, '0')}`;
const [P, A, CARD] = [id('P'), id('A'), id('C')];
const PR = 'https://github.com/acme/web/pull/1';
const [HEAD, NEWER] = ['a'.repeat(40), 'c'.repeat(40)];
const WF = 'd'.repeat(64);
const FRAME = '0123456789abcdef';
const item = (n: string, body = `góp ý ${n}`): PrFeedbackItem => ({
  id: n, body, contentHash: createHash('sha256').update(prFeedbackHashInput({ body })).digest('hex'), kind: 'comment', author: 'binh', bot: false, prAuthor: false, createdAt: 1, url: PR, resolved: false,
});
const pick = (...items: PrFeedbackItem[]) => items.map(({ id: i, contentHash }) => ({ id: i, contentHash }));
type Read = Extract<PrRead, { reading: unknown }>;
type Start = ApiInput<'pr.feedback.start'>;

function setup({ card = null as string | null } = {}) {
  env = harness();
  const { db, services } = env;
  db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('${P}', 'p', 'p', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('${WF}', '{"source":"built-in","workflow":{"schema":"aidev/workflow@1","id":"wf","title":"W","steps":[{"id":"pr","uses":"git.pr"}]}}', 1)`);
  let seq = 0;
  const session = (sid: string, parent: string | null, request: string, state: string): string => {
    db.prepare(`INSERT INTO sessions (id, seq, project_id, parent_id, workflow_snapshot, title, request, params_json, budget_json, state, workspace_pin_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, '${WF}', 't', ?, '{}', ?, ?, ?, 1, 1)`).run(sid, ++seq, P, parent, request, JSON.stringify({ tokens: 500_000, turns: 40, minutes: 60, decisions: { calls: 5, memoryCalls: 1 } }), state,
      JSON.stringify({ user: 'an', baseSha: 'b'.repeat(40), baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true }));
    return sid;
  };
  /** Session `sid` đã đẩy lên PR. */
  const pushed = (sid: string): void => {
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'pr', 1, 1, 'passed', ?)").run(`r${sid}`, sid, JSON.stringify({ kind: 'pr', url: PR, pushedSha: HEAD }));
  };
  pushed(session(A, null, 'Làm trang đăng nhập.', 'succeeded'));
  const reading = (over: Partial<PrReading> = {}): PrReading => ({ state: 'open', branch: 'aidev/an/1-dang-nhap', headSha: HEAD, fork: false, changedAt: 1, approved: 0, changesRequested: 1, items: [item('1'), item('2')], hasOlder: false, ...over });
  const remote: { next: PrRead } = { next: { reading: reading(), foreign: null, newPrReason: null, rate: null } };
  const forks: PrFixInput[] = [];
  const givenTo = (sid: string) => db.prepare('SELECT remote_id AS item FROM pr_feedback_given WHERE session_id = ?').all<{ item: string }>(sid).map((r) => r.item);
  /** Góp ý đã ghi, nhìn từ trong transaction tạo session. */
  const givenInside: string[][] = [];
  const crash = { afterCreated: false };
  /** `before` chạy ngay trước khi lõi ghi session. */
  const stop = { count: 0, before: () => {} };
  const rework: { port?: ReworkPort } = {};
  connectPrFeedback(env.router, {
    onRework: (port) => (rework.port = port),
    read: () => Promise.resolve(remote.next), cardInReview: () => Promise.resolve(card), stops: () => stop.count,
    fork: (input, onCreated) => {
      forks.push(input);
      stop.before();
      const sid = id(`F${forks.length}`);
      services.events.transact((emit) => {
        session(sid, input.sessionId, input.request, 'running');
        onCreated(sid, emit);
        givenInside.push(givenTo(sid));
        if (crash.afterCreated) throw new Error('hỏng giữa chừng');
      });
      return Promise.resolve(toDetail(requireSessionRow(db, sid), readSnapshotBrief(db, WF)));
    },
  });
  const start = (over: Partial<Start> = {}) => env.call('pr.feedback.start', { sessionId: A, headSha: HEAD, items: pick(item('1')), frameId: FRAME, ...over });
  const refused = (over: Partial<Start> = {}) => start(over).then(() => 'đã giao', (e: { error: { code: string; reason?: string } }) => [e.error.code, e.error.reason]);
  return {
    rework: () => rework.port?.look(A), refreshRework: (ms: number) => rework.port?.refresh(A, ms),
    db, forks, givenTo, givenInside, crash, stop, start, refused, pushed, reading,
    remote: (over: Partial<PrReading>, more: Partial<Read> = {}) => void (remote.next = { reading: reading(over), foreign: null, newPrReason: null, rate: null, ...more }),
    fail: (error: 'offline' | 'gh_missing') => void (remote.next = { error, rate: null }),
    end: (sid: string) => db.prepare("UPDATE sessions SET state = 'succeeded' WHERE id = ?").run(sid),
    ran: (sid: string, n: number, output: object) => db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, ?, 1, 1, 'passed', ?)").run(`a${n}${sid}`, sid, `s${n}`, JSON.stringify(output)),
    /** Bước `pr` của session sửa vừa lỗi, session dừng và chạy tiếp được. */
    failed: (sid: string, n: number, output: object | null, resumable = 1) => {
      db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'pr', ?, 1, 'failed', ?)").run(`b${n}${sid}`, sid, n, output && JSON.stringify(output));
      db.prepare("UPDATE sessions SET state = 'failed', state_reason = 'workspace_error', resumable = ?, workspace_pin_json = json_set(workspace_pin_json, '$.continues', json(?)) WHERE id = ?").run(resumable, JSON.stringify({ prUrl: PR, branch: 'aidev/an/1-dang-nhap', sha: HEAD }), sid);
    },
    blocked: (sid: string) => env.call<ApiOutput<'pr.pushBlocked'>>('pr.pushBlocked', { sessionId: sid }),
    summary: (sid: string) => env.call<ApiOutput<'pr.fixSummary'>>('pr.fixSummary', { sessionId: sid }),
    view: () => env.call<ApiOutput<'pr.feedback'>>('pr.feedback.refresh', { sessionId: A }),
  };
}

it('AC-10-29, AC-10-38: đủ điều kiện → tách từ commit cuối, đẩy tiếp vào PR cũ; chữ agent nhận trùng chữ màn chọn soạn', async () => {
  const t = setup();
  const view = await t.view();
  await t.start({ note: 'Ưu tiên G1.' });
  const text = prFeedbackRequest({ request: view?.request ?? '', note: 'Ưu tiên G1.', items: view?.entries.map((e) => e.item) ?? [], selected: new Set(['1']), frameId: FRAME }).text;
  expect(t.forks).toEqual([{ sessionId: A, request: text, budget: { tokens: 500_000, turns: 40, minutes: 60 }, sha: HEAD, continues: { prUrl: PR, branch: 'aidev/an/1-dang-nhap', sha: HEAD } }]);
  const events = t.db.prepare("SELECT actor, session_id AS s, payload_json AS p FROM events WHERE type = 'pr_feedback_given'").all<{ actor: string; s: string; p: string }>();
  expect(events.map((e) => [e.actor, e.s, JSON.parse(e.p) as unknown])).toEqual([['user', id('F1'), { prUrl: PR, sessionId: id('F1'), count: 1, newPr: false }]]);
  expect((await t.view())?.entries.map((e) => e.given)).toEqual([{ sessionId: id('F1'), changed: false }, null]);
});

describe('AC-10-29: thiếu một điều kiện → chỉ mở được PR mới, từ commit của app', () => {
  it.each<[string, Partial<PrReading>, Partial<Read>]>([
    ['pr_not_open', { state: 'merged' }, {}], ['pr_not_open', { state: 'closed' }, {}],
    ['pr_not_own_branch', { fork: true }, {}], ['pr_not_own_branch', { branch: 'aidev/binh/1-dang-nhap' }, {}], ['pr_not_own_branch', { branch: 'feature/x' }, {}],
    ['pr_history_rewritten', {}, { newPrReason: 'pr_history_rewritten' }], ['pr_commit_missing', {}, { newPrReason: 'pr_commit_missing' }], ['pr_config_changed', {}, { newPrReason: 'pr_config_changed' }],
  ])('%s %j', async (reason, over, more) => {
    const t = setup();
    t.remote(over, more);
    expect((await t.view())?.target).toEqual({ newPrReason: reason, blockContinue: null, blockNewPr: null });
    expect(await t.refused()).toEqual(['conflict', reason]);
    expect(t.forks).toEqual([]);
    await t.start({ newPr: true });
    expect(t.forks).toMatchObject([{ sha: null, continues: null }]);
  });
});

it('R14: đủ điều kiện mà người dùng chọn "Mở PR mới" → tách từ commit cuối của PR, không đẩy vào PR cũ', async () => {
  const t = setup();
  await t.start({ newPr: true });
  expect(t.forks).toMatchObject([{ sha: HEAD, continues: null }]);
});

it('AC-10-40, AC-10-43: góp ý hoặc commit cuối đổi giữa lúc xem và lúc giao → feedback_changed, không tạo session', async () => {
  const t = setup();
  t.remote({ headSha: NEWER });
  expect(await t.refused()).toEqual(['conflict', 'feedback_changed']);
  t.remote({ items: [item('1', 'đã sửa lời'), item('2')] });
  expect(await t.refused()).toEqual(['conflict', 'feedback_changed']);
  expect(await t.refused({ items: pick(item('9')) })).toEqual(['conflict', 'feedback_changed']);
  expect(t.forks).toEqual([]);
  t.remote({ headSha: NEWER });
  await t.start({ headSha: NEWER });
  expect(t.forks).toMatchObject([{ sha: NEWER }]);
});

it('AC-10-40: PR đang có session sửa, hoặc bấm giao hai lần liền → fix_running, chỉ một session', async () => {
  const t = setup();
  const both = await Promise.all([t.refused(), t.refused()]);
  expect(both).toEqual(['đã giao', ['conflict', 'fix_running']]);
  expect(await t.refused({ newPr: true })).toEqual(['conflict', 'fix_running']);
  expect((await t.view())?.target.blockContinue).toEqual({ reason: 'fix_running', sessionId: id('F1') });
  expect(t.forks).toHaveLength(1);
});

it('AC-17-42, AC-17-44: lần sửa của thẻ hỏi cùng kho góp ý và cùng điều kiện; không tra lại bảng; đọc hỏng thì báo chưa đọc được', async () => {
  const t = setup({ card: CARD });
  expect(await t.rework()).toMatchObject({ prUrl: PR, headSha: null, block: 'pr_unreadable' });
  await t.refreshRework(0);
  expect(await t.rework()).toEqual({ prUrl: PR, headSha: HEAD, branch: 'aidev/an/1-dang-nhap', newPrReason: null, foreign: null, block: null });
  t.fail('offline');
  await t.refreshRework(60_000);
  expect((await t.rework())?.block).toBeNull();
  await t.refreshRework(0);
  expect(await t.rework()).toMatchObject({ headSha: HEAD, block: 'pr_unreadable' });
  t.remote({ state: 'merged' });
  await t.refreshRework(0);
  expect(await t.rework()).toMatchObject({ newPrReason: 'pr_not_open', block: null });
  t.remote({});
  await t.start();
  expect(await t.rework()).toMatchObject({ block: 'fix_running' });
});

it('AC-10-41: vòng hai tách từ session của vòng một và dùng yêu cầu gốc, không lặp góp ý cũ', async () => {
  const t = setup();
  await t.start();
  t.end(id('F1'));
  t.pushed(id('F1'));
  t.remote({ headSha: NEWER });
  await t.start({ headSha: NEWER, items: pick(item('2')) });
  expect(t.forks[1]).toMatchObject({ sessionId: id('F1'), sha: NEWER });
  expect(t.forks[1]?.request.startsWith('Làm trang đăng nhập.\n\n')).toBe(true);
  expect(t.forks[1]?.request).not.toContain('góp ý 1');
});

it('AC-10-42: tóm tắt lần sửa = lời kể cuối của agent đã che secret, không phải nhận xét của bước review, kèm commit đã đẩy; chưa xong hay không phải lần sửa → null', async () => {
  const t = setup();
  await t.start();
  const fix = id('F1');
  t.ran(fix, 1, { finalText: 'kế hoạch' });
  t.ran(fix, 2, { finalText: `G1: đã sửa ghp_${'a1B2'.repeat(9)}` });
  t.ran(fix, 3, { finalText: 'đạt', structured: { verdict: 'pass' } });
  expect(await t.summary(fix)).toBeNull();
  t.end(fix);
  expect(await t.summary(fix)).toEqual({ answer: 'G1: đã sửa [REDACTED]', cut: false, commit: null });
  t.pushed(fix);
  expect((await t.summary(fix))?.commit).toBe(HEAD);
  t.ran(fix, 4, { finalText: `đầu ${'x'.repeat(PR_FIX_ANSWER_MAX)} G2: không sửa` });
  const long = await t.summary(fix);
  expect([long?.cut, long?.answer.length, long?.answer.startsWith('đầu'), long?.answer.endsWith('G2: không sửa')]).toEqual([true, PR_FIX_ANSWER_MAX, false, true]);
  expect(await t.summary(A)).toBeNull();
});

describe('AC-10-30: lý do không đẩy tiếp được', () => {
  it.each(PR_PUSH_BLOCKS)('%s → trả đúng mã và link PR cũ, đọc từ dữ liệu đã lưu', async (reason) => {
    const t = setup();
    await t.start();
    t.failed(id('F1'), 1, { pushBlocked: reason });
    expect(await t.blocked(id('F1'))).toEqual({ prUrl: PR, reason });
  });

  it('dừng vì lỗi git khác, kể cả sau một lần bị chặn → null', async () => {
    const t = setup();
    await t.start();
    const fix = id('F1');
    t.failed(fix, 1, { pushBlocked: 'pr_head_moved' });
    t.failed(fix, 2, null);
    expect(await t.blocked(fix)).toBeNull();
    t.failed(fix, 3, { message: '[pr_head_moved] x' });
    expect(await t.blocked(fix)).toBeNull();
  });

  it('đã chạy tiếp, hoặc đã bỏ PR cũ, hoặc không chạy tiếp được → null', async () => {
    const t = setup();
    await t.start();
    const fix = id('F1');
    t.failed(fix, 1, { pushBlocked: 'pr_not_open' }, 0);
    expect(await t.blocked(fix)).toBeNull();
    t.failed(fix, 2, { pushBlocked: 'pr_not_open' });
    t.db.prepare("UPDATE sessions SET workspace_pin_json = json_remove(workspace_pin_json, '$.continues') WHERE id = ?").run(fix);
    expect(await t.blocked(fix)).toBeNull();
    t.failed(fix, 3, { pushBlocked: 'pr_not_open' });
    t.db.prepare("UPDATE sessions SET state = 'queued' WHERE id = ?").run(fix);
    expect(await t.blocked(fix)).toBeNull();
  });

  it('F03 R1c: lần sau bị chặn không làm mất link PR của lần đã đẩy', async () => {
    const t = setup();
    await t.start();
    t.pushed(id('F1'));
    t.failed(id('F1'), 2, { pushBlocked: 'pr_not_open' });
    expect(JSON.parse(requireSessionRow(t.db, id('F1')).prOutputJson ?? 'null')).toMatchObject({ kind: 'pr', url: PR });
  });
});

it('R14: ghi góp ý đã giao cùng transaction với việc tạo session: hỏng giữa chừng thì không còn gì, giao lại được', async () => {
  const t = setup();
  t.crash.afterCreated = true;
  await expect(t.start()).rejects.toThrow('hỏng giữa chừng');
  expect(t.givenInside).toEqual([['1']]);
  expect(t.givenTo(id('F1'))).toEqual([]);
  expect(t.db.prepare('SELECT id FROM sessions').all()).toEqual([{ id: A }]);
  t.crash.afterCreated = false;
  await t.start();
  expect(t.givenTo(id('F2'))).toEqual(['1']);
});

it('F17 R17: bấm "Dừng hết" trong lúc đang giao → stopped_all, không còn session hay góp ý đã giao; bấm từ trước đó thì không cản', async () => {
  const t = setup();
  t.stop.count = 1;
  t.stop.before = () => void t.stop.count++;
  expect(await t.refused()).toEqual(['conflict', 'stopped_all']);
  expect(t.db.prepare('SELECT id FROM sessions').all()).toEqual([{ id: A }]);
  expect(t.givenTo(id('F1'))).toEqual([]);
  t.stop.before = () => {};
  await t.start();
  expect(t.givenTo(id('F2'))).toEqual(['1']);
});

it.each(['{hỏng', '[]', '{"tokens":"x"}'])('dữ liệu cũ hỏng (%s): budget thì theo mặc định, danh tính lúc tạo session thì chỉ mở PR mới; không báo lỗi internal', async (raw) => {
  const t = setup();
  t.db.prepare('UPDATE sessions SET budget_json = ?, workspace_pin_json = ? WHERE id = ?').run(raw, raw, A);
  expect((await t.view())?.target.newPrReason).toBe('pr_not_own_branch');
  await t.start({ newPr: true });
  expect(t.forks[0]).toMatchObject({ budget: undefined, continues: null });
});

it('AC-10-37: mất mạng → pr_unreadable cả hai cách, không tự chuyển sang PR mới; đọc lại được thì giao được', async () => {
  const t = setup();
  await t.view();
  t.fail('offline');
  expect([await t.refused(), await t.refused({ newPr: true })]).toEqual([['conflict', 'pr_unreadable'], ['conflict', 'pr_unreadable']]);
  t.remote({});
  await t.start();
  expect(t.forks).toHaveLength(1);
});

it('R15: máy không có `gh` → chỉ giao ý ghi thêm và mở PR mới', async () => {
  const t = setup();
  t.fail('gh_missing');
  expect((await t.view())?.target).toEqual({ newPrReason: 'gh_missing', blockContinue: null, blockNewPr: null });
  await t.start({ headSha: null, items: [], note: 'Sửa lỗi font.', newPr: true });
  expect(t.forks).toMatchObject([{ request: 'Làm trang đăng nhập.\n\nAdditional request from the user:\nSửa lỗi font.', sha: null, continues: null }]);
});

it('R14: PR của thẻ đang "Chờ review" → sửa tiếp được, không mở được PR mới từ đây', async () => {
  const t = setup({ card: CARD });
  expect((await t.view())?.target).toEqual({ newPrReason: null, blockContinue: null, blockNewPr: { reason: 'card_in_review', cardId: CARD } });
  expect(await t.refused({ newPr: true })).toEqual(['conflict', 'card_in_review']);
  await t.start();
  expect(t.forks).toHaveLength(1);
});

it('AC-10-39: góp ý 4 001 ký tự → không giao được, không tạo session', async () => {
  const t = setup();
  const long = item('1', 'x'.repeat(4001));
  t.remote({ items: [long] });
  expect(await t.refused({ items: pick(long) })).toEqual(['validation_failed', undefined]);
  expect(t.forks).toEqual([]);
});

it('AC-10-39: từng góp ý trong trần mà cả yêu cầu quá 20 000 ký tự → không giao được, không tạo session; bớt một góp ý thì giao được', async () => {
  const t = setup();
  const many = ['1', '2', '3', '4', '5'].map((n) => item(n, 'x'.repeat(4000)));
  t.remote({ items: many });
  await expect(t.start({ items: pick(...many) })).rejects.toMatchObject({ error: { code: 'validation_failed', fieldErrors: { request: 'request_too_long' } } });
  expect(t.forks).toEqual([]);
  await t.start({ items: pick(...many.slice(1)) });
  expect(t.forks).toHaveLength(1);
});
