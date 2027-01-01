// T-10-35 (F10 R11, R13; ADR-030): đọc một PR bằng `gh` giả. Dữ liệu theo đúng dạng GitHub trả cho `PR_QUERY`.
import { type PrFeedbackItem, type ProcessResult, isNewFeedback } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type GhClient, readPr } from '../src/index.ts';

const URL_PR = 'https://github.com/team/app/pull/7';
const REMOTE = 'git@github.com:team/app.git';
const user = (login: string) => ({ __typename: 'User', login });
const page = <T>(nodes: T[], hasPreviousPage = false) => ({ pageInfo: { hasPreviousPage }, nodes });
const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 1, minute)).toISOString();
const post = (id: string, minute: number, author: unknown, body = `chữ ${id}`) => ({ id, body, createdAt: at(minute), url: `${URL_PR}#${id}`, author });
const review = (id: string, minute: number, author: unknown, state: string, body?: string) => {
  const { createdAt, ...rest } = post(id, minute, author, body);
  return { ...rest, state, submittedAt: state === 'PENDING' ? null : createdAt };
};
const line = (id: string, minute: number, author: unknown, over: object = {}) => ({ ...post(id, minute, author), state: 'SUBMITTED', diffHunk: '@@ -1 +1 @@\n+a', ...over });
const thread = (id: string, comments: unknown[], over: object = {}) => ({ id, isResolved: false, isOutdated: false, path: 'src/a.ts', line: 12, comments: page(comments), ...over });

const PR = {
  state: 'OPEN', isCrossRepository: false, headRefName: 'aidev/an/12-sua', headRefOid: 'a'.repeat(40), updatedAt: at(50), author: user('an'),
  latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }, { state: 'CHANGES_REQUESTED' }, { state: 'DISMISSED' }] },
  reviews: page<unknown>([]), comments: page<unknown>([]), reviewThreads: page<unknown>([]),
};
const RATE = { cost: 1, remaining: 4999, limit: 5000, resetAt: at(59) };
const answer = (pullRequest: unknown, rateLimit: unknown = RATE) => ({ stdout: JSON.stringify({ data: { rateLimit, repository: { pullRequest } } }) });

function fakeGh(out: Partial<ProcessResult>) {
  const calls: { cwd: string; args: readonly string[]; stdin: string }[] = [];
  const base: ProcessResult = { outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' };
  const gh: GhClient = { run: async (cwd, args, o) => (calls.push({ cwd, args, stdin: o?.stdin ?? '' }), { ...base, ...out }) };
  return { gh, calls, read: (prUrl = URL_PR, remoteUrl = REMOTE) => readPr(gh, { repo: '/r', prUrl, remoteUrl }) };
}
async function reading(over: object) {
  const r = await fakeGh(answer({ ...PR, ...over })).read();
  if (!r.ok) throw new Error(r.error);
  return r.reading;
}
const byId = (items: readonly PrFeedbackItem[]) => Object.fromEntries(items.map((i) => [i.id, i]));

describe('adapters/git — readPr (T-10-35)', () => {
  it('AC-10-33: đủ ba loại, đúng nhãn, file, dòng; cũ trước, mới sau; mục chọn sẵn đúng R13', async () => {
    const r = await reading({
      reviews: page([review('sua', 1, user('binh'), 'CHANGES_REQUESTED'), review('rut', 2, user('chi'), 'DISMISSED'), review('rong', 3, user('binh'), 'APPROVED', ' \n')]),
      comments: page([post('chu-pr', 9, user('an')), post('bot', 4, { __typename: 'Bot', login: 'quet-code' }), post('da-xoa', 5, null)]),
      reviewThreads: page([
        thread('t1', [line('dong', 6, user('binh')), line('tra-loi', 8, user('an'))]),
        thread('t2', [line('xong', 7, user('binh'))], { isResolved: true, isOutdated: true, line: null }),
      ]),
    });
    expect(r.items.map((i) => i.id)).toEqual(['sua', 'rut', 'bot', 'da-xoa', 'dong', 'xong', 'tra-loi', 'chu-pr']);
    const items = byId(r.items);
    expect(items.sua).toMatchObject({ kind: 'review', author: 'binh', bot: false, prAuthor: false, reviewState: 'changes_requested', createdAt: Date.parse(at(1)), url: `${URL_PR}#sua` });
    expect(items.dong).toMatchObject({ kind: 'line', resolved: false, at: { path: 'src/a.ts', line: 12, diffHunk: '@@ -1 +1 @@\n+a', outdated: false, threadId: 't1' } });
    expect(items.xong).toMatchObject({ resolved: true, at: { outdated: true } });
    expect(items.xong?.at).not.toHaveProperty('line');
    expect([items.bot?.bot, items['chu-pr']?.prAuthor, items['da-xoa']?.author, items['da-xoa']?.prAuthor]).toEqual([true, true, 'ghost', false]);
    expect(r.items.filter((item) => isNewFeedback({ item, given: null })).map((i) => i.id)).toEqual(['sua', 'da-xoa', 'dong', 'tra-loi', 'chu-pr']);
    expect(r).toMatchObject({ state: 'open', branch: 'aidev/an/12-sua', headSha: 'a'.repeat(40), fork: false, changedAt: Date.parse(at(50)), hasOlder: false });
  });

  it('AC-10-33: số người duyệt và yêu cầu sửa lấy theo review mới nhất của từng người, không đếm mọi review', async () => {
    const r = await reading({
      latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }] },
      reviews: page([review('a', 1, user('binh'), 'CHANGES_REQUESTED'), review('b', 2, user('binh'), 'APPROVED', '')]),
    });
    expect([r.approved, r.changesRequested, r.items.map((i) => i.id)]).toEqual([1, 0, ['a']]);
  });

  it('AC-10-61: bản review có dòng mã của app → phần chung và góp ý theo dòng của bản đó là của AI, không chọn sẵn; người khác, kể cả người trả lời AI, vẫn chọn sẵn', async () => {
    const mark = '<!-- aidev-review:01J00000000000000000000001 -->';
    const of = (reviewId: string) => ({ pullRequestReview: { id: reviewId } });
    const r = await reading({
      reviews: page([review('ai', 1, user('chi'), 'COMMENTED', `AI review qua aidev.\n\n${mark}\n`), review('nguoi', 2, user('chi'), 'COMMENTED', `${mark}\nTôi chép lại dòng trên.`)]),
      reviewThreads: page([thread('t1', [line('dong-ai', 3, user('chi'), of('ai')), line('tra-loi', 4, user('an'), of('khac'))]), thread('t2', [line('dong-nguoi', 5, user('chi'), of('nguoi'))])]),
    });
    expect(r.items.filter((i) => i.ai).map((i) => i.id)).toEqual(['ai', 'dong-ai']);
    expect(byId(r.items).ai?.body).toBe('AI review qua aidev.');
    expect(byId(r.items).nguoi?.body).toContain(mark);
    expect(r.items.filter((item) => isNewFeedback({ item, given: null })).map((i) => i.id)).toEqual(['nguoi', 'tra-loi', 'dong-nguoi']);
  });

  it('AC-10-61: duyệt hay yêu cầu sửa mà có dòng mã → vẫn là của người: không nhãn AI, chọn sẵn, giữ nguyên chữ', async () => {
    const body = 'Cần sửa.\n\n<!-- aidev-review:01J00000000000000000000001 -->';
    const r = await reading({ reviews: page([review('yc', 1, user('chi'), 'CHANGES_REQUESTED', body), review('duyet', 2, user('an'), 'APPROVED', body)]) });
    expect(r.items.map((item) => [item.ai, item.body, isNewFeedback({ item, given: null })])).toEqual([[undefined, body, true], [undefined, body, true]]);
  });

  it('bản nháp chưa gửi của người đang đăng nhập không phải góp ý', async () => {
    const r = await reading({ reviews: page([review('nhap', 1, user('an'), 'PENDING')]), reviewThreads: page([thread('t', [line('nhap-dong', 1, user('an'), { state: 'PENDING' })])]) });
    expect(r.items).toEqual([]);
  });

  it('R11: giữ 100 mục mới nhất mỗi loại; còn mục cũ hơn ở bất kỳ loại nào thì báo', async () => {
    const many = Array.from({ length: 60 }, (_, i) => line(`m${i}`, i, user('binh')));
    const r = await reading({ reviewThreads: page([thread('t1', many), thread('t2', many.map((c, i) => ({ ...c, id: `n${i}` })))]) });
    expect([r.items.length, r.hasOlder, r.items[0]?.createdAt]).toEqual([100, true, Date.parse(at(10))]);
    for (const over of [{ reviews: page([], true) }, { comments: page([], true) }, { reviewThreads: page([], true) }, { reviewThreads: page([{ ...thread('t', []), comments: page([], true) }]) }]) {
      expect((await reading(over)).hasOlder).toBe(true);
    }
  });

  it('một mục sai khuôn → chỉ bỏ mục đó và đếm lại, các mục khác vẫn có', async () => {
    const r = await fakeGh(answer({
      ...PR, reviews: page([review('la', 1, user('binh'), 'TRANG_THAI_MOI'), review('tot', 2, user('binh'), 'COMMENTED'), review('rong', 3, user('binh'), 'TRANG_THAI_MOI', '')]),
      reviewThreads: page([thread('t', [line('dai', 3, user('binh'))], { path: 'a/'.repeat(3000) })]),
    })).read();
    expect(r).toMatchObject({ ok: true, skipped: 2, reading: { items: [{ id: 'tot' }], hasOlder: false } });
  });

  it('INV-12: chữ và đoạn code đã che secret; mã băm tính trên chữ đã che', async () => {
    const key = `ghp_${'A1b2'.repeat(9)}`;
    const plain = await reading({ comments: page([post('c', 1, user('binh'), 'khoá [REDACTED] nhé')]) });
    const r = await reading({ comments: page([post('c', 1, user('binh'), `khoá ${key} nhé`)]), reviewThreads: page([thread('t', [line('d', 2, user('binh'), { diffHunk: `+${key}` })])]) });
    expect(JSON.stringify(r)).not.toContain(key);
    expect(r.items[0]?.body).toBe('khoá [REDACTED] nhé');
    expect(r.items[0]?.contentHash).toBe(plain.items[0]?.contentHash);
  });

  it('đoạn code quá dài giữ phần cuối, nơi có dòng được góp ý', async () => {
    const r = await reading({ reviewThreads: page([thread('t', [line('d', 2, user('binh'), { diffHunk: `${'x\n'.repeat(6000)}+dòng này` })])]) });
    expect(r.items[0]?.at?.diffHunk).toHaveLength(8000);
    expect(r.items[0]?.at?.diffHunk.endsWith('+dòng này')).toBe(true);
  });

  it('AC-10-35: một lần gọi, chỉ truy vấn; không có chữ nào của người dùng trên dòng lệnh', async () => {
    const f = fakeGh(answer(PR));
    expect(await f.read()).toMatchObject({ ok: true, rate: { cost: 1, remaining: 4999, limit: 5000, resetAt: Date.parse(at(59)) } });
    expect(f.calls.map((c) => [c.cwd, c.args])).toEqual([['/r', ['api', 'graphql', '--hostname=github.com', '--input=-']]]);
    const sent = JSON.parse(f.calls[0]?.stdin ?? '') as { query: string; variables: unknown };
    expect(sent.variables).toEqual({ owner: 'team', name: 'app', number: 7 });
    expect(sent.query).toMatch(/^query\(/);
    expect(sent.query).not.toMatch(/mutation|subscription/i);
  });

  it('AC-10-35: PR ở host khác `origin`, link không phải PR của GitHub, repo không có remote → không gọi gì', async () => {
    const f = fakeGh(answer(PR));
    for (const [url, remote] of [
      ['https://github.example.test/team/app/pull/7', REMOTE], ['https://github.com@evil.test/team/app/pull/7', REMOTE], ['https://github.com/team/app/issues/7', REMOTE],
      ['https://gitlab.com/team/app/-/merge_requests/7', 'https://gitlab.com/team/app.git'], [`${URL_PR}/files?x=1`, REMOTE], [URL_PR, ''],
    ] as const) expect(await f.read(url, remote), url).toEqual({ ok: false, error: 'host_unsupported' });
    expect(f.calls).toEqual([]);
    expect(await readPr(undefined, { repo: '/r', prUrl: URL_PR, remoteUrl: REMOTE })).toEqual({ ok: false, error: 'gh_missing' });
  });

  it('mã lỗi: chưa đăng nhập, không có quyền, mất mạng, hết lượt, còn lại', async () => {
    const cases: [Partial<ProcessResult>, string][] = [
      [{ exitCode: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login' }, 'not_logged_in'],
      [{ exitCode: 1, stderr: 'gh: Bad credentials (HTTP 401)' }, 'not_logged_in'],
      [{ exitCode: 1, stderr: 'gh: Could not resolve to a Repository with the name \'team/app\'.' }, 'no_access'],
      [{ exitCode: 1, stderr: 'gh: Resource protected by organization SAML enforcement. (HTTP 403)' }, 'no_access'],
      [{ exitCode: 1, stderr: 'gh: You have exceeded a secondary rate limit. (HTTP 403)' }, 'rate_limited'],
      [{ exitCode: 1, stdout: '{"errors":[{"type":"RATE_LIMITED"}]}' }, 'rate_limited'],
      [{ exitCode: 1, stderr: 'error connecting to api.github.com' }, 'offline'],
      [{ outcome: 'timeout', exitCode: null }, 'offline'],
      [{ outcome: 'spawn_error', exitCode: null }, 'gh_missing'],
      [{ exitCode: 1, stderr: 'lỗi lạ' }, 'failed'],
      [{ stdout: '{"data"' }, 'failed'],
      [answer(null), 'no_access'],
      [answer({ ...PR, state: 'LẠ' }), 'failed'],
    ];
    for (const [out, error] of cases) expect(await fakeGh(out).read(), JSON.stringify(out)).toEqual({ ok: false, error });
  });

  it('máy chủ không tính lượt → rate null', async () => {
    expect(await fakeGh(answer(PR, null)).read()).toMatchObject({ ok: true, rate: null });
  });
});
