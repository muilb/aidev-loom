// Kho và hai query của góp ý trên PR (F10 R11–R14; T-10-36).
import { type ApiOutput, type PrFeedbackItem, type PrFeedbackTarget, prFeedbackHashInput, type PrReading } from '@aidev/contracts';
import { type Harness, harness } from '@aidev/kernel/testing';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrStore, registerPrFeedbackHandlers, SNAPSHOT_MAX } from '../src/index.ts';

let env: Harness;
afterEach(() => env.db.close());

const id = (c: string): string => `01J${c.padStart(23, '0')}`;
const P = id('P');
const SHA = 'a'.repeat(40);
const url = (n: number): string => `https://github.com/acme/web/pull/${n}`;
const TARGET: PrFeedbackTarget = { newPrReason: null, blockContinue: null, blockNewPr: null };

const hashOf = (i: PrFeedbackItem): string => createHash('sha256').update(prFeedbackHashInput(i)).digest('hex');
const item = (n: string, over: Partial<PrFeedbackItem> = {}): PrFeedbackItem => ({
  id: n, contentHash: 'f'.repeat(64), kind: 'comment', author: 'lan', bot: false, prAuthor: false, body: `góp ý ${n}`, createdAt: 1, url: `${url(1)}#${n}`, resolved: false, ...over,
});
const reading = (items: PrFeedbackItem[], over: Partial<PrReading> = {}): PrReading => ({
  state: 'open', branch: 'aidev/an/sua-loi', headSha: SHA, fork: false, changedAt: 100, approved: 1, changesRequested: 2, items, hasOlder: false, ...over,
});

function setup() {
  env = harness();
  const { db } = env;
  db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('${P}', 'p', 'p', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{"workflow":{"steps":[{"id":"pr","uses":"git.pr"}]}}', 1)`);
  let seq = 0;
  /** `pr`: số PR đã đẩy lên; null = chưa tới bước tạo PR; chuỗi = kết quả không phải PR. */
  const session = (name: string, pr: number | 'compare' | null, { state = 'succeeded', parent = null as string | null, request = `yêu cầu ${name}` } = {}): string => {
    db.prepare(`INSERT INTO sessions (id, seq, project_id, parent_id, workflow_snapshot, title, request, params_json, state, workspace_pin_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'w', 't', ?, '{}', ?, '{}', 1, 1)`).run(id(name), ++seq, P, parent, request, state);
    const out = pr === 'compare' ? { kind: 'compare', url: url(9), pushedSha: SHA } : { kind: 'pr', url: url(pr ?? 0), pushedSha: SHA };
    if (pr !== null) db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'pr', 1, 1, 'passed', ?)").run(`r${name}`, id(name), JSON.stringify(out));
    return id(name);
  };
  let now = 1000;
  const store = createPrStore({ db, now: () => now });
  const asked: unknown[] = [];
  registerPrFeedbackHandlers(env.router, { read: () => Promise.reject(new Error('không được đọc')), target: (pr) => (asked.push(pr), TARGET) });
  return {
    db, store, session, asked, at: (t: number) => void (now = t),
    ref: (sessionId: string, n = 1) => ({ prUrl: url(n), projectId: P, sessionId }),
    feedback: (sessionId: string) => env.call<ApiOutput<'pr.feedback'>>('pr.feedback', { sessionId }),
    summary: async () => (await env.call<ApiOutput<'pr.feedbackSummary'>>('pr.feedbackSummary', { projectId: P })).items,
  };
}

describe('pr.feedback', () => {
  it('session không có PR do máy này tạo → null; session lạ → not_found', async () => {
    const t = setup();
    expect(await t.feedback(t.session('A', null))).toBeNull();
    expect(await t.feedback(t.session('B', 'compare'))).toBeNull();
    await expect(t.feedback(id('X'))).rejects.toMatchObject({ error: { code: 'not_found' } });
  });

  it('có PR mà chưa đọc lần nào → có link và yêu cầu gốc, chưa có góp ý', async () => {
    const t = setup();
    const a = t.session('A', 1);
    expect(await t.feedback(a)).toEqual({
      prUrl: url(1), latestSessionId: a, request: 'yêu cầu A', reading: null, entries: [], readAt: null, error: null, foreign: null, target: TARGET, runningSessionId: null, rounds: 0,
    });
    expect(t.asked).toEqual([{ prUrl: url(1), projectId: P, sessionId: a, watch: null, runningSessionId: null }]);
  });

  it('AC-10-37: đọc lỗi → giữ bản đã đọc và giờ của nó, kèm lý do; đọc lại được → hết lý do, thay cả bản cũ', async () => {
    const t = setup();
    const a = t.session('A', 1);
    t.store.saveReading(t.ref(a), { reading: reading([item('1'), item('2')]), foreign: null, newPrReason: null }, 2000);
    t.at(5000);
    t.store.saveError(t.ref(a), 'offline', 6000);
    expect(await t.feedback(a)).toMatchObject({ readAt: 1000, error: 'offline', reading: { approved: 1, changesRequested: 2 }, entries: [{ item: { id: '1' } }, { item: { id: '2' } }] });
    expect(t.store.get(url(1))?.nextReadAt).toBe(6000);
    t.store.saveReading(t.ref(a), { reading: reading([item('3')]), foreign: null, newPrReason: null }, null);
    const after = await t.feedback(a);
    expect(after).toMatchObject({ readAt: 5000, error: null });
    expect(after?.entries.map((e) => e.item.id)).toEqual(['3']);
  });

  it('chưa đọc được lần nào mà lỗi → có lý do, không có giờ đọc', async () => {
    const t = setup();
    const a = t.session('A', 1);
    t.store.saveError(t.ref(a), 'not_logged_in', null);
    expect(await t.feedback(a)).toMatchObject({ reading: null, readAt: null, error: 'not_logged_in' });
  });

  it('bản ghi hỏng → coi như chưa đọc, không lỗi', async () => {
    const t = setup();
    const a = t.session('A', 1);
    t.store.saveReading(t.ref(a), { reading: reading([item('1')]), foreign: null, newPrReason: null }, null);
    for (const bad of ['{', '{"reading":{"state":"la"}}']) {
      t.db.prepare('UPDATE pr_watch SET snapshot_json = ?').run(bad);
      expect(await t.feedback(a)).toMatchObject({ reading: null, entries: [], readAt: null });
    }
  });

  it('góp ý đã giao: nhãn theo lần giao gần nhất, `changed` khi góp ý bị sửa sau đó; đếm vòng và session đang sửa', async () => {
    const t = setup();
    const a = t.session('A', 1);
    t.store.saveReading(t.ref(a), { reading: reading([item('1'), item('2'), item('3')]), foreign: null, newPrReason: null }, null);
    const [one, two] = t.store.get(url(1))?.reading?.items ?? [];
    if (!one || !two) throw new Error('thiếu góp ý');
    const b = t.session('B', 1, { parent: a, request: 'yêu cầu A + góp ý' });
    t.store.give(b, url(1), [one, two]);
    const c = t.session('C', null, { parent: b, state: 'running', request: 'yêu cầu A + góp ý lần hai' });
    t.store.give(c, url(1), [two]);
    t.store.saveReading(t.ref(b), { reading: reading([item('1', { body: 'đã sửa' }), item('2'), item('3')]), foreign: null, newPrReason: null }, null);
    const v = await t.feedback(a);
    expect(v?.entries.map((e) => e.given)).toEqual([{ sessionId: b, changed: true }, { sessionId: c, changed: false }, null]);
    expect(v).toMatchObject({ latestSessionId: b, request: 'yêu cầu A', runningSessionId: c, rounds: 2 });
    t.db.prepare("UPDATE sessions SET state = 'cancelled' WHERE id = ?").run(c);
    expect(await t.feedback(b)).toMatchObject({ runningSessionId: null, rounds: 2 });
  });

  it('chỉ giao ý ghi thêm → vẫn biết session đang sửa, không góp ý nào thành "đã giao"', async () => {
    const t = setup();
    const a = t.session('A', 1);
    t.store.saveReading(t.ref(a), { reading: reading([item('1')]), foreign: null, newPrReason: null }, null);
    const b = t.session('B', null, { parent: a, state: 'queued' });
    t.store.give(b, url(1), []);
    expect(await t.feedback(a)).toMatchObject({ runningSessionId: b, rounds: 1, entries: [{ given: null }] });
    expect([t.store.isFix(b), t.store.isFix(a)]).toEqual([true, false]);
  });

  it('sửa ở PR mới: yêu cầu gốc vẫn là của session đầu tiên', async () => {
    const t = setup();
    const a = t.session('A', 1);
    const b = t.session('B', 2, { parent: a, request: 'yêu cầu A + góp ý' });
    t.store.give(b, url(1), []);
    expect(await t.feedback(b)).toMatchObject({ prUrl: url(2), latestSessionId: b, request: 'yêu cầu A', rounds: 0 });
  });
});

it('AC-10-34 (INV-12): khoá trong góp ý, đoạn code, tên người viết và file không vào DB; mã băm tính trên chữ đã che', async () => {
  const t = setup();
  const a = t.session('A', 1);
  const key = `ghp_${'a1B2'.repeat(9)}`;
  const line = item('1', { kind: 'line', body: `dùng ${key} đi`, author: key, at: { path: `${key}.ts`, line: 3, diffHunk: `+ token = ${key}`, outdated: false, threadId: 't' } });
  const foreign = { count: 1, authors: [{ name: key, bot: false }], files: [{ path: `x/${key}`, flagged: false }], moreFiles: 0 };
  t.store.saveReading(t.ref(a), { reading: reading([line], { branch: `aidev/an/${key}` }), foreign, newPrReason: 'pr_config_changed' }, null);
  expect(JSON.stringify(t.db.prepare('SELECT * FROM pr_watch').all())).not.toContain(key);
  const got = (await t.feedback(a))?.entries[0]?.item;
  if (!got) throw new Error('thiếu góp ý');
  expect(got.body).toBe('dùng [REDACTED] đi');
  expect(got.contentHash).toBe(hashOf(got));
});

describe('pr.feedbackSummary', () => {
  it('mỗi PR một dòng: số góp ý mới, session gần nhất, session đang sửa; chưa đọc đứng đầu, rồi mới đổi', async () => {
    const t = setup();
    const a = t.session('A', 1);
    const b = t.session('B', 2);
    const c = t.session('C', 3);
    const fix = t.session('D', 1, { parent: a });
    const busy = t.session('E', null, { parent: fix, state: 'awaiting_approval' });
    const review = (n: string, reviewState: 'dismissed' | 'changes_requested') => item(n, { kind: 'review', reviewState });
    t.store.saveReading(t.ref(fix), { reading: reading([item('1'), item('2'), item('3', { bot: true }), item('4', { resolved: true }), review('5', 'dismissed'), review('6', 'changes_requested')]), foreign: null, newPrReason: null }, null);
    t.store.give(busy, url(1), [{ id: '1', contentHash: hashOf(item('1')) }]);
    t.store.saveReading(t.ref(b, 2), { reading: reading([item('7')], { state: 'merged', changedAt: 500 }), foreign: null, newPrReason: null }, null);
    expect(await t.summary()).toEqual([
      { prUrl: url(3), latestSessionId: c, state: null, newCount: 0, approved: 0, changesRequested: 0, runningSessionId: null },
      { prUrl: url(2), latestSessionId: b, state: 'merged', newCount: 0, approved: 1, changesRequested: 2, runningSessionId: null },
      { prUrl: url(1), latestSessionId: fix, state: 'open', newCount: 2, approved: 1, changesRequested: 2, runningSessionId: busy },
    ]);
  });

  it('không đọc lại bản đã lưu; góp ý bị sửa sau khi giao, hoặc dọn session đã giao, thì góp ý lại là mới', async () => {
    const t = setup();
    const a = t.session('A', 1);
    const fix = t.session('D', null, { parent: a });
    t.store.saveReading(t.ref(a), { reading: reading([item('1'), item('2')]), foreign: null, newPrReason: null }, null);
    t.store.give(fix, url(1), [{ id: '1', contentHash: hashOf(item('1')) }]);
    const parse = vi.spyOn(JSON, 'parse');
    expect((await t.summary())[0]?.newCount).toBe(1);
    expect(parse.mock.calls.filter(([text]) => text.includes('góp ý 1'))).toEqual([]);
    parse.mockRestore();
    t.store.saveReading(t.ref(a), { reading: reading([item('1', { body: 'sửa sau khi giao' }), item('2')]), foreign: null, newPrReason: null }, null);
    expect((await t.summary())[0]?.newCount).toBe(2);
    t.store.forget(fix);
    expect((await t.summary())[0]?.newCount).toBe(2);
  });

  it('project chưa có PR nào → rỗng', async () => {
    const t = setup();
    t.session('A', null);
    expect(await t.summary()).toEqual([]);
  });
});

it('góp ý quá nhiều chữ → bỏ mục cũ nhất cho vừa trần, báo còn mục cũ hơn; không cắt đôi một ký tự', async () => {
  const t = setup();
  const a = t.session('A', 1);
  const body = `a${'😀'.repeat(35_000)}`;
  const items = Array.from({ length: 40 }, (_, i) => item(String(i), { body, createdAt: i + 1 }));
  t.store.saveReading(t.ref(a), { reading: reading(items), foreign: null, newPrReason: null }, null);
  const view = await t.feedback(a);
  const kept = view?.entries.map((e) => Number(e.item.id)) ?? [];
  expect(kept.length).toBeGreaterThan(20);
  expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => 40 - kept.length + i));
  expect(view?.reading?.hasOlder).toBe(true);
  expect(view?.entries[0]?.item.body).toBe(`a${'😀'.repeat(34_999)}`);
  expect(t.db.prepare('SELECT length(snapshot_json) AS n FROM pr_watch').get<{ n: number }>()?.n).toBeLessThan(SNAPSHOT_MAX + 5000);
});

it('dọn một session: mất lần đọc và góp ý đã giao của đúng session đó', () => {
  const t = setup();
  const a = t.session('A', 1);
  const b = t.session('B', 2);
  for (const [s, n] of [[a, 1], [b, 2]] as const) {
    t.store.saveReading(t.ref(s, n), { reading: reading([item('1')]), foreign: null, newPrReason: null }, null);
    t.store.give(s, url(n), [{ id: '1', contentHash: hashOf(item('1')) }]);
  }
  t.store.forget(a);
  expect([t.store.get(url(1)), t.store.given(url(1)).size, t.store.fixSessions(url(1))]).toEqual([null, 0, []]);
  expect([t.store.get(url(2))?.sessionId, t.store.given(url(2)).size]).toEqual([b, 1]);
});
