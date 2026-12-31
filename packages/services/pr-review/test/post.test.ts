// Đăng nhận xét của AI lên PR (F10 R21–R23; T-10-64) trên DB thật và router của lõi, với GitHub giả nhớ những bản đã nhận.
import { type ApiInput, type ApiOutput, composePrReview, type PrDiffLines, prReviewHashInput, type PrReviewPost } from '@aidev/contracts';
import { type Harness, harness } from '@aidev/kernel/testing';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type PrPostPort, registerPrReviewHandlers, UNSEEN_MS } from '../src/index.ts';

let env: Harness;
/** Thời gian engine đã chạy (`performance.now()`), tách khỏi giờ máy `env.clock.t`. */
let uptime = 0;
beforeEach(() => void vi.spyOn(performance, 'now').mockImplementation(() => uptime));
afterEach(() => {
  vi.restoreAllMocks();
  env.db.close();
});

const id = (c: string): string => `01J${c.padStart(23, '0')}`;
const [P, S, WF] = [id('P'), id('S'), 'd'.repeat(64)];
const PR = 'https://github.com/acme/web/pull/7';
const HEAD = 'a'.repeat(40);
const LINK = `${PR}#pullrequestreview-1`;
type Draft = ApiOutput<'pr.review.draft'>;
type Post = ApiInput<'pr.review.post'>;
type Sent = Awaited<ReturnType<PrPostPort['send']>>;

function setup() {
  env = harness();
  const { db } = env;
  db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('${P}', 'p', 'p', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('${WF}', '{}', 1)`);
  const pin = { user: 'an', baseSha: 'b'.repeat(40), baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true };
  const fromPr = { prUrl: PR, number: 7, headSha: HEAD, targetBranch: 'main', fork: false, configSha: 'c'.repeat(40) };
  db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, workspace_pin_json, created_at, updated_at)
    VALUES (?, 1, ?, ?, 't', '{}', 'succeeded', ?, 1, 1)`).run(S, P, WF, JSON.stringify({ ...pin, fromPr }));
  db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('r', ?, 's', 1, 1, 'passed')").run(S);
  const finding = (c: string, line: number | null, severity = 'major', state = 'open') =>
    db.prepare(`INSERT INTO findings (id, session_id, fingerprint, file, line, severity, message, source, state, first_seen_run, last_seen_run, created_at, updated_at)
      VALUES (?, ?, ?, 'src/a.ts', ?, ?, ?, 'review', ?, 'r', 'r', 1, 1)`).run(id(c), S, c, line, severity, `lỗi ${c}`, state);
  finding('1', 3);
  finding('2', 4);
  finding('3', 99);
  finding('4', 5, 'info', 'dismissed');
  finding('5', 6, 'major', 'resolved');
  const github = {
    pr: { ok: true, account: 'an', state: 'open', prHead: HEAD, newCommits: 0 } as Awaited<ReturnType<PrPostPort['state']>>,
    diff: { 'src/a.ts': [[1, 10]] } as PrDiffLines | null,
    /** Kết quả app nhận được; `took`: GitHub có nhận bản đó thật không. */
    next: { sent: { result: 'posted', reviewUrl: LINK } as Sent, took: true },
    canFind: true,
    got: [] as { headSha: string; post: PrReviewPost; account: string }[],
    during: async () => {},
    finding: async () => {},
    reading: async () => {},
  };
  const port: PrPostPort = {
    state: () => github.reading().then(() => github.pr),
    diff: () => Promise.resolve(github.diff),
    async send({ headSha, post }) {
      await github.during();
      if (github.next.took) github.got.push({ headSha, post, account: github.pr.ok ? github.pr.account : '' });
      return github.next.sent;
    },
    async find({ account, postId }) {
      const reviewUrl = github.got.some((g) => g.account === account && g.post.body.includes(postId)) ? LINK : null;
      await github.finding();
      return github.canFind ? { ok: true, reviewUrl } : { ok: false };
    },
  };
  const none = () => { throw new Error('không dùng'); };
  const register = () => registerPrReviewHandlers(env.router, { pr: { open: none, read: none }, file: { keep: none, drop: none }, baseBranch: none, post: port, locale: () => 'vi' });
  register();
  const restart = () => {
    env.handlers.clear();
    register();
  };
  const draft = () => env.call<Draft>('pr.review.draft', { sessionId: S });
  /** Người dùng mở màn chọn, chọn các finding này rồi xem trước. */
  const seen = async (picked = ['1', '2', '3'], over: Partial<Post> = {}): Promise<{ input: Post; shown: PrReviewPost }> => {
    const d = await draft();
    const items = d.items.filter((i) => picked.map(id).includes(i.id)).map((i) => ({ ...i, text: i.message }));
    const shown = composePrReview({ items, summary: 'Nhìn chung ổn.', account: d.account ?? '', locale: 'vi', postId: d.postId, diff: d.diff ?? {} });
    const previewHash = createHash('sha256').update(prReviewHashInput(shown), 'utf8').digest('hex');
    return { shown, input: { sessionId: S, items: items.map(({ id: i, text }) => ({ id: i, text })), summary: 'Nhìn chung ổn.', postId: d.postId, previewHash, ...over } };
  };
  const post = (input: Post) => env.call<ApiOutput<'pr.review.post'>>('pr.review.post', input);
  const refused = (input: Post) => post(input).then(() => 'đã đăng', (e: { error?: { reason?: string } }) => e.error?.reason ?? String(e));
  const events = () => env.committed.filter((e) => e.type === 'pr_review_posted').map((e) => ({ actor: e.actor, payload: e.payload }));
  return { db, github, draft, seen, post, refused, events, finding, restart };
}

it('AC-10-56, AC-10-57: gửi đúng một bản, trùng từng ký tự bản đã xem, ở commit đã review; dòng ngoài phần đổi vào phần chung; event actor user, không có chữ', async () => {
  const t = setup();
  const { input, shown } = await t.seen();
  expect(await t.post(input)).toEqual({ result: 'posted', reviewUrl: LINK, count: 3 });
  expect(t.github.got).toEqual([{ headSha: HEAD, post: shown, account: 'an' }]);
  expect(shown.comments.map((c) => c.line)).toEqual([3, 4]);
  expect(shown.body).toContain('`src/a.ts:99` **major**: lỗi 3');
  expect(t.events()).toEqual([{ actor: 'user', payload: { prUrl: PR, sessionId: S, count: 3, reviewUrl: LINK } }]);
  expect(JSON.stringify(t.db.prepare('SELECT * FROM pr_review_posts').all())).not.toMatch(/lỗi|Nhìn chung/);
});

it('R21, R23: màn chọn có finding đã bỏ qua, không có finding đã xử lý; đăng rồi thì mang dấu đã đăng', async () => {
  const t = setup();
  const before = await t.draft();
  expect(before).toMatchObject({ prUrl: PR, number: 7, headSha: HEAD, account: 'an', state: 'open', prHead: HEAD, newCommits: 0, last: null });
  expect(before.items.map((i) => [i.id, i.dismissed, i.posted])).toEqual([[id('1'), false, false], [id('2'), false, false], [id('3'), false, false], [id('4'), true, false]]);
  await t.post((await t.seen(['1'])).input);
  const after = await t.draft();
  expect(after.items.filter((i) => i.posted).map((i) => i.id)).toEqual([id('1')]);
  expect(after.last).toEqual({ state: 'posted', reviewUrl: LINK });
  t.github.pr = { ok: false };
  t.github.diff = null;
  expect(await t.draft()).toMatchObject({ account: null, state: null, newCommits: null, prHead: null, diff: null });
});

it('R22: máy không còn commit của PR → vẫn đăng được, mọi nhận xét ở phần chung', async () => {
  const t = setup();
  t.github.diff = null;
  await t.post((await t.seen()).input);
  expect(t.github.got[0]?.post).toMatchObject({ comments: [], body: expect.stringContaining('`src/a.ts:3`') as string });
});

describe('AC-10-58: chưa chắc đã đăng', () => {
  it('GitHub đã nhận mà app không biết → bấm lại tìm thấy mã, không gửi lần hai, dù PR đã gộp; ghi một event', async () => {
    const t = setup();
    t.github.next.sent = { result: 'unknown' };
    expect(await t.refused((await t.seen()).input)).toBe('unconfirmed');
    expect((await t.draft()).last).toEqual({ state: 'unknown', reviewUrl: null });
    expect(t.events()).toEqual([]);
    const { input } = await t.seen(['1']);
    t.github.pr = { ok: true, account: 'an', state: 'merged', prHead: HEAD, newCommits: 0 };
    expect(await t.post(input)).toEqual({ result: 'found', reviewUrl: LINK, count: 3 });
    expect(t.github.got).toHaveLength(1);
    expect(t.events()).toHaveLength(1);
  });

  it('không đọc được PR → chưa gửi; vừa gửi xong mà không thấy mã → cũng chưa gửi; lâu hơn mà vẫn không có → gửi', async () => {
    const t = setup();
    t.github.next = { sent: { result: 'unknown' }, took: false };
    const { input } = await t.seen();
    expect(await t.refused(input)).toBe('unconfirmed');
    t.github.next = { sent: { result: 'posted', reviewUrl: LINK }, took: true };
    expect(await t.refused(input)).toBe('unconfirmed');
    uptime += UNSEEN_MS;
    t.github.canFind = false;
    expect(await t.refused(input)).toBe('unconfirmed');
    expect(t.github.got).toEqual([]);
    t.github.canFind = true;
    expect(await t.post(input)).toMatchObject({ result: 'posted' });
    expect(t.github.got).toHaveLength(1);
  });

  it.each([['nhảy tới một ngày', 86_400_000], ['bị chỉnh lùi một ngày', -86_400_000]])('R23: giờ máy %s → vẫn chờ đúng một khoảng từ lần gửi rồi mới gửi lại', async (_n, ms) => {
    const t = setup();
    t.github.next = { sent: { result: 'unknown' }, took: false };
    const { input } = await t.seen();
    await t.refused(input);
    t.github.next = { sent: { result: 'posted', reviewUrl: LINK }, took: true };
    env.clock.t += ms;
    uptime += UNSEEN_MS - 1;
    expect(await t.refused(input)).toBe('unconfirmed');
    uptime += 1;
    expect(await t.post(input)).toMatchObject({ result: 'posted' });
  });

  it('R23: app mở lại → đếm lại từ đầu', async () => {
    const t = setup();
    t.github.next = { sent: { result: 'unknown' }, took: false };
    await t.refused((await t.seen()).input);
    uptime += UNSEEN_MS;
    t.github.next = { sent: { result: 'posted', reviewUrl: LINK }, took: true };
    t.restart();
    expect(await t.refused((await t.seen()).input)).toBe('unconfirmed');
    uptime += UNSEEN_MS;
    expect(await t.post((await t.seen()).input)).toMatchObject({ result: 'posted' });
  });

  it('R23: lần chưa chắc luôn là lần màn chọn hiện, kể cả khi giờ máy đã lùi về trước lần đăng xong', async () => {
    const t = setup();
    await t.post((await t.seen(['1'])).input);
    env.clock.t -= 86_400_000;
    t.github.next = { sent: { result: 'unknown' }, took: true };
    expect(await t.refused((await t.seen(['2'])).input)).toBe('unconfirmed');
    expect((await t.draft()).last).toEqual({ state: 'unknown', reviewUrl: null });
  });

  it('chỉ lần đã gửi thật mới mang mã của lần bấm; bấm lúc lần khác còn chưa chắc thì không', async () => {
    const t = setup();
    t.github.next = { sent: { result: 'unknown' }, took: false };
    const { input } = await t.seen();
    await expect(t.post(input)).rejects.toMatchObject({ error: { reason: 'unconfirmed', details: { postId: input.postId } } });
    await expect(t.post((await t.seen(['1'])).input)).rejects.toSatisfy((e: { error: { reason?: string; details?: unknown } }) => e.error.reason === 'unconfirmed' && e.error.details === undefined);
  });

  it('đổi tài khoản `gh` giữa hai lần bấm → vẫn tìm bản của tài khoản đã gửi', async () => {
    const t = setup();
    t.github.next.sent = { result: 'unknown' };
    await t.refused((await t.seen()).input);
    t.github.pr = { ok: true, account: 'binh', state: 'open', prHead: HEAD, newCommits: 0 };
    expect(await t.post((await t.seen()).input)).toMatchObject({ result: 'found' });
  });

  it('app tắt lúc đang gửi → mở lại thì thành chưa chắc đã đăng; đăng xong mà không ghi được nhật ký cũng vậy', async () => {
    const t = setup();
    t.github.during = () => new Promise(() => {});
    void t.post((await t.seen()).input);
    await expect.poll(async () => (await t.draft()).last?.state).toBe('sending');
    env.handlers.clear();
    registerPrReviewHandlers(env.router, { post: {} } as never);
    expect(t.db.prepare('SELECT state FROM pr_review_posts').all()).toEqual([{ state: 'unknown' }]);
    env.db.close();

    const u = setup();
    u.github.during = () => Promise.resolve(void u.db.exec("CREATE TRIGGER chan BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'hỏng nhật ký'); END"));
    expect(await u.refused((await u.seen()).input)).toContain('hỏng nhật ký');
    expect(u.db.prepare('SELECT state, review_url FROM pr_review_posts').all()).toEqual([{ state: 'unknown', review_url: null }]);
  });

  it('R23: hai lần bấm cùng đi tìm mã của lần trước → chỉ một lần được gửi, chỉ một event', async () => {
    for (const took of [false, true]) {
      const t = setup();
      t.github.next = { sent: { result: 'unknown' }, took };
      const { input } = await t.seen();
      await t.refused(input);
      uptime += UNSEEN_MS;
      t.github.next = { sent: { result: 'posted', reviewUrl: LINK }, took: true };
      const waiting: (() => void)[] = [];
      t.github.finding = () => new Promise((resolve) => void waiting.push(resolve));
      const both = [t.refused(input), t.refused(input)];
      await expect.poll(() => waiting.length).toBe(2);
      waiting[0]?.();
      // Lần thứ nhất đang gửi thì lần thứ hai mới tìm xong.
      t.github.during = () => new Promise((resolve) => (waiting[1]?.(), setTimeout(resolve, 20)));
      if (took) waiting[1]?.();
      await Promise.all(both);
      expect([t.github.got.length, t.events().length]).toEqual([1, 1]);
      env.db.close();
    }
    setup();
  });

  it('R23: bấm hai lần liền tay → chỉ một bản', async () => {
    const t = setup();
    const { input } = await t.seen();
    let release = () => {};
    t.github.during = () => new Promise((resolve) => (release = resolve));
    const first = t.post(input);
    await expect.poll(async () => (await t.draft()).last?.state).toBe('sending');
    expect(await t.refused(input)).toBe('unconfirmed');
    expect(await t.refused((await t.seen(['1'])).input)).toBe('unconfirmed');
    release();
    await first;
    expect(await t.post(input)).toEqual({ result: 'found', reviewUrl: LINK, count: 3 });
    expect(t.github.got).toHaveLength(1);
  });
});

describe('R23: hai cửa sổ cùng mở màn chọn', () => {
  it('cửa sổ kia đã đăng sau lúc màn này đọc PR → không đăng trùng; đọc lại thì thấy "đã đăng" và đăng tiếp được', async () => {
    const t = setup();
    const a = await t.seen();
    const b = await t.seen(['1', '2']);
    env.clock.t += 1000;
    await t.post(a.input);
    expect(await t.refused(b.input)).toBe('preview_changed');
    expect(t.github.got).toHaveLength(1);
    env.clock.t += 1000;
    expect((await t.draft()).items.filter((i) => i.posted)).toHaveLength(3);
    // Đã thấy nhãn mà vẫn chọn lại thì là ý của người dùng.
    expect(await t.post((await t.seen(['1'])).input)).toMatchObject({ result: 'posted' });
  });

  it.each([['đứng yên', 0], ['bị chỉnh lùi một ngày', -86_400_000]])('giờ máy %s giữa hai lần bấm → vẫn không đăng trùng', async (_n, ms) => {
    const t = setup();
    const [a, b] = [await t.seen(), await t.seen()];
    env.clock.t += ms;
    await t.post(a.input);
    expect(await t.refused(b.input)).toBe('preview_changed');
    expect(t.github.got).toHaveLength(1);
    // Màn đọc sau lần đăng đó thì đăng được, dù giờ máy đang lùi hay vừa được chỉnh lại.
    const c = await t.seen(['1']);
    env.clock.t -= ms;
    expect(await t.post(c.input)).toMatchObject({ result: 'posted' });
  });

  it('màn mở từ trước khi engine chạy lại → phải đọc lại, không gửi', async () => {
    const t = setup();
    const { input, shown } = await t.seen();
    // Mã mà engine này chưa từng phát; chữ và mã băm vẫn khớp nhau.
    const postId = `${input.postId.slice(0, -1)}${input.postId.endsWith('0') ? '1' : '0'}`;
    const old = { ...shown, body: shown.body.replace(input.postId, postId) };
    expect(await t.refused({ ...input, postId, previewHash: createHash('sha256').update(prReviewHashInput(old), 'utf8').digest('hex') })).toBe('preview_changed');
    expect(t.github.got).toHaveLength(0);
  });

  it('cửa sổ kia đăng xong đúng lúc màn này đang hỏi PR → cũng không đăng trùng', async () => {
    const t = setup();
    const [a, b] = [await t.seen(), await t.seen()];
    env.clock.t += 1000;
    const waiting: (() => void)[] = [];
    t.github.reading = () => new Promise((resolve) => void waiting.push(resolve));
    const late = t.refused(b.input);
    await expect.poll(() => waiting.length).toBe(1);
    t.github.reading = async () => {};
    await t.post(a.input);
    waiting[0]?.();
    expect(await late).toBe('preview_changed');
    expect(t.github.got).toHaveLength(1);
  });
});

describe('Không gửi gì', () => {
  it('AC-10-59: có commit mới → phải xác nhận; PR đã gộp, đã đóng hay không đọc được → không đăng', async () => {
    const t = setup();
    const [PUSHED, AGAIN] = ['e'.repeat(40), 'f'.repeat(40)];
    const { input } = await t.seen();
    for (const state of ['merged', 'closed'] as const) {
      t.github.pr = { ok: true, account: 'an', state, prHead: HEAD, newCommits: 0 };
      expect(await t.refused({ ...input, allowPrHead: HEAD })).toBe('pr_not_open');
    }
    t.github.pr = { ok: false };
    expect(await t.refused(input)).toBe('pr_unreadable');
    t.github.pr = { ok: true, account: 'an', state: 'open', prHead: PUSHED, newCommits: 2 };
    await expect(t.post(input)).rejects.toMatchObject({ error: { reason: 'new_commits', details: { newCommits: 2 } } });
    // Đồng ý với PUSHED, nhưng lúc gửi PR đã đổi tiếp, kể cả khi số commit mới vẫn bằng cũ (đẩy đè).
    t.github.pr = { ok: true, account: 'an', state: 'open', prHead: AGAIN, newCommits: 2 };
    expect(await t.refused({ ...input, allowPrHead: PUSHED })).toBe('new_commits');
    expect(t.github.got).toEqual([]);
    expect(await t.post({ ...input, allowPrHead: AGAIN })).toMatchObject({ result: 'posted' });
  });

  it('AC-10-56: chữ, tài khoản, dòng gắn hay finding khác bản đã xem → preview_changed', async () => {
    const t = setup();
    const { input } = await t.seen();
    const [first, ...rest] = input.items;
    expect(await t.refused({ ...input, summary: 'khác' })).toBe('preview_changed');
    expect(await t.refused({ ...input, items: [{ id: first?.id ?? '', text: 'khác' }, ...rest] })).toBe('preview_changed');
    expect(await t.refused({ ...input, items: [...input.items, { id: id('5'), text: 'đã xử lý' }] })).toBe('preview_changed');
    t.github.diff = {};
    expect(await t.refused(input)).toBe('preview_changed');
    t.github.diff = { 'src/a.ts': [[1, 10]] };
    t.github.pr = { ok: true, account: 'binh', state: 'open', prHead: HEAD, newCommits: 0 };
    expect(await t.refused(input)).toBe('preview_changed');
    expect([t.github.got, (await t.draft()).last]).toEqual([[], null]);
  });

  it('AC-10-60: vượt trần → nêu mục vượt; GitHub từ chối → không đăng gì, bấm lại đúng bản đó thì gửi được', async () => {
    const t = setup();
    const { input } = await t.seen();
    const long = { ...input, items: input.items.map((i) => (i.id === id('2') ? { ...i, text: 'x'.repeat(4001) } : i)) };
    await expect(t.post(long)).rejects.toMatchObject({ error: { code: 'validation_failed', reason: 'over_limits', details: { problem: 'item_too_long', id: id('2'), limit: 4000, actual: 4001 } } });
    t.github.next = { sent: { result: 'refused', message: 'Line could not be resolved' }, took: false };
    await expect(t.post(input)).rejects.toMatchObject({ error: { reason: 'rejected', message: 'Line could not be resolved' } });
    expect((await t.draft()).last).toEqual({ state: 'failed', reviewUrl: null });
    t.github.next = { sent: { result: 'posted', reviewUrl: LINK }, took: true };
    expect(await t.post(input)).toMatchObject({ result: 'posted' });
  });

  it('R21: session chưa kết thúc, hay không bắt đầu từ PR → từ chối cả xem lẫn đăng', async () => {
    const t = setup();
    const { input } = await t.seen();
    t.db.exec("UPDATE sessions SET state = 'running'");
    expect(await t.refused(input)).toBe('session_running');
    t.db.exec("UPDATE sessions SET state = 'succeeded', workspace_pin_json = json_remove(workspace_pin_json, '$.fromPr')");
    expect(await t.refused(input)).toBe('not_from_pr');
    await expect(t.draft()).rejects.toMatchObject({ error: { reason: 'not_from_pr' } });
    expect(t.github.got).toEqual([]);
  });
});
