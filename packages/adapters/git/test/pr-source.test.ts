// T-10-56 (F10 R17, R19; ADR-036): đọc PR để bắt đầu session bằng `gh` giả. Dữ liệu theo đúng dạng GitHub trả cho hai truy vấn.
import { PR_SOURCE_LIMITS, prFilesComplete, type ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type GhClient, readOpenPrs, readPrSource } from '../src/index.ts';

const REMOTE = 'git@github.com:team/app.git';
const URL_PR = 'https://github.com/team/app/pull/7';
const user = (login: string) => ({ __typename: 'User', login });
const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 1, minute)).toISOString();
const page = <T>(nodes: T[], hasPreviousPage = false) => ({ pageInfo: { hasPreviousPage }, nodes });
const filesPage = (paths: string[], endCursor: string | null = null) => ({ pageInfo: { endCursor, hasNextPage: endCursor !== null }, nodes: paths.map((path) => ({ path })) });
const HEAD = { number: 7, title: 'Kiểm email', isDraft: false, isCrossRepository: false, author: user('an'), updatedAt: at(50) };
const PR = {
  ...HEAD, state: 'OPEN', headRefName: 'nhanh', headRefOid: 'a'.repeat(40), body: 'Mô tả', baseRefName: 'phat-hanh', changedFiles: 3, files: filesPage(['src/a.ts']),
  commits: { totalCount: 2 },
  latestOpinionatedReviews: { nodes: [] }, reviews: page<unknown>([]), comments: page<unknown>([]), reviewThreads: page<unknown>([]),
};
// Khoá mẫu, không phải khoá thật; ghép lúc chạy để bộ quét khoá của repo không báo.
const KEY = `ghp_${'a1B2c3D4e5'.repeat(4)}`.slice(0, 40);

function fakeGh(repository: unknown, out: Partial<ProcessResult> = {}, root: unknown = { submodules: null, attributes: null }) {
  const calls: { args: readonly string[]; stdin: string }[] = [];
  const base: ProcessResult = { outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' };
  // Như GitHub thật: `file(path:)` với file không có trong repo thì cả truy vấn báo NOT_FOUND và `gh` thoát mã 1, dù vẫn kèm dữ liệu.
  const answer = (stdin: string): Partial<ProcessResult> => {
    const data = { data: { repository: stdin.includes('object(expression:') ? root : repository } };
    return /\bfile\(path:/.test(stdin) ? { exitCode: 1, stdout: JSON.stringify({ ...data, errors: [{ type: 'NOT_FOUND' }] }), stderr: 'gh: Could not resolve file for path' } : { stdout: JSON.stringify(data) };
  };
  const gh: GhClient = { run: async (_cwd, args, o) => (calls.push({ args, stdin: o?.stdin ?? '' }), { ...base, ...answer(o?.stdin ?? ''), ...out }) };
  return {
    calls, open: (remoteUrl = REMOTE) => readOpenPrs(gh, { repo: '/r', remoteUrl }),
    source: (prUrl = URL_PR, remoteUrl = REMOTE) => readPrSource(gh, { repo: '/r', prUrl, remoteUrl }),
  };
}

describe('adapters/git — đọc PR để bắt đầu session (T-10-56)', () => {
  it('danh sách PR đang mở: đúng người viết, nháp, fork; còn PR ngoài danh sách thì báo; mục hỏng bỏ riêng', async () => {
    const nodes = [{ ...HEAD, isDraft: true }, { ...HEAD, number: 6, isCrossRepository: true, author: { __typename: 'Bot', login: 'cap-nhat' } }, { ...HEAD, number: 5, author: null }];
    const f = fakeGh({ pullRequests: { totalCount: 3, nodes } });
    const r = await f.open();
    if (!r.ok) throw new Error(r.error);
    expect(r.items.map((i) => [i.prUrl, i.author, i.bot, i.draft, i.fork, i.updatedAt])).toEqual([
      [URL_PR, 'an', false, true, false, Date.parse(at(50))], ['https://github.com/team/app/pull/6', 'cap-nhat', true, false, true, Date.parse(at(50))],
      ['https://github.com/team/app/pull/5', 'ghost', false, false, false, Date.parse(at(50))],
    ]);
    expect(r.more).toBe(false);
    expect(await fakeGh({ pullRequests: { totalCount: 51, nodes } }).open()).toMatchObject({ more: true });
    expect(await fakeGh({ pullRequests: { totalCount: 2, nodes: [HEAD, { ...HEAD, number: 0 }] } }).open()).toMatchObject({ items: [{ number: 7 }], more: true });
    expect(await fakeGh({ pullRequests: { totalCount: 0, nodes: [] } }).open()).toEqual({ ok: true, items: [], more: false });
  });

  it('AC-10-49 (phần đọc): tiêu đề, mô tả, branch đích, số commit và file, góp ý kèm người viết', async () => {
    const comments = page([{ id: 'c1', body: 'Nhớ thêm test', createdAt: at(3), url: `${URL_PR}#c1`, author: user('binh') }], true);
    const r = await fakeGh({ pullRequest: { ...PR, comments } }).source();
    expect(r).toMatchObject({
      ok: true,
      source: {
        prUrl: URL_PR, number: 7, title: 'Kiểm email', author: 'an', bot: false, draft: false, fork: false, description: 'Mô tả', headSha: 'a'.repeat(40), targetBranch: 'phat-hanh',
        commits: 2, changedFiles: 3, files: [{ path: 'src/a.ts', flagged: false }], submodules: false, lfs: false, hasOlder: true, skipped: 0, card: null, feedback: [{ id: 'c1', author: 'binh', body: 'Nhớ thêm test', kind: 'comment' }],
      },
    });
  });

  it('R18, R20: các file PR đổi; PR có submodule hay file LFS không, hỏi ở đúng commit cuối; repo không có hai file đó vẫn đọc được PR', async () => {
    const read = async (root: unknown, files: unknown = null) => {
      const f = fakeGh({ pullRequest: { ...PR, files } }, {}, root);
      const r = await f.source();
      const { variables } = JSON.parse(f.calls[1]?.stdin ?? '{}') as { variables: Record<string, string> };
      expect([variables['submodules'], variables['attributes']]).toEqual([`${PR.headRefOid}:.gitmodules`, `${PR.headRefOid}:.gitattributes`]);
      return r.ok ? [r.source.submodules, r.source.lfs, r.source.files] : r;
    };
    expect(await read({ submodules: { __typename: 'Blob' }, attributes: { text: '*.bin filter=lfs diff=lfs\n' } })).toEqual([true, true, []]);
    expect(await read({ submodules: null, attributes: { text: '*.txt text\n' } }, filesPage([`a/${KEY}`]))).toEqual([false, false, [{ path: 'a/[REDACTED]', flagged: false }]]);
    expect(await read({ submodules: null, attributes: null }, filesPage(['src/a.ts']))).toEqual([false, false, [{ path: 'src/a.ts', flagged: false }]]);
  });

  it('R8b: nhãn cần xem kỹ tính trên tên gốc, nên còn nguyên khi tên bị che hoặc bị cắt', async () => {
    const names = [`token=${'k'.repeat(16)}.sh`, `${'a/'.repeat(PR_SOURCE_LIMITS.path / 2)}chay.sh`];
    const r = await fakeGh({ pullRequest: { ...PR, files: filesPage(names) } }).source();
    const files = r.ok ? r.source.files : [];
    expect(files.map((f) => f.flagged)).toEqual([true, true]);
    expect(files.some((f) => f.path.endsWith('.sh'))).toBe(false);
  });

  it('T-10-70: đọc hết file theo lượt 100, tới trần 1 000; PR có commit mới giữa chừng hoặc một lượt lỗi thì không trả danh sách thiếu', async () => {
    const read = async (total: number, broken: { from: number; answer: Partial<ProcessResult> } | null = null, movedAt = Infinity) => {
      const afters: string[] = [];
      const gh: GhClient = { run: async (_cwd, _args, o) => {
        const { query, variables } = JSON.parse(o?.stdin ?? '{}') as { query: string; variables: { after?: string } };
        const from = Number(variables.after ?? 0);
        const base: ProcessResult = { outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' };
        if (query.includes('object(expression:')) return { ...base, stdout: JSON.stringify({ data: { repository: { submodules: null, attributes: null } } }) };
        if (variables.after !== undefined) afters.push(variables.after);
        if (broken && from >= broken.from) return { ...base, ...broken.answer };
        const to = Math.min(total, from + 100);
        const files = filesPage(Array.from({ length: to - from }, (_, i) => `f${from + i}`), to < total ? String(to) : null);
        return { ...base, stdout: JSON.stringify({ data: { repository: { pullRequest: { ...PR, changedFiles: total, headRefOid: (from >= movedAt ? 'b' : 'a').repeat(40), files } } } }) };
      } };
      const r = await readPrSource(gh, { repo: '/r', prUrl: URL_PR, remoteUrl: REMOTE });
      return [r.ok ? [r.source.files.length, r.source.files.at(-1)?.path, prFilesComplete(r.source)] : r.error, afters.length];
    };
    expect(await read(100)).toEqual([[100, 'f99', true], 0]);
    expect(await read(250)).toEqual([[250, 'f249', true], 2]);
    expect(await read(1000)).toEqual([[1000, 'f999', true], 9]);
    expect(await read(1001)).toEqual([[1000, 'f999', false], 9]);
    expect(await read(250, null, 200)).toEqual(['failed', 2]);
    expect(await read(250, { from: 100, answer: { exitCode: 1, stderr: 'API rate limit exceeded' } })).toEqual(['rate_limited', 1]);
  });

  it('AC-10-50 (phần đọc): khoá trong tiêu đề, mô tả, góp ý bị che trước khi trả', async () => {
    const comments = page([{ id: 'c1', body: `khoá ${KEY}`, createdAt: at(3), url: `${URL_PR}#c1`, author: user('binh') }]);
    const r = await fakeGh({ pullRequest: { ...PR, title: `t ${KEY}`, body: `m ${KEY}`, comments } }).source();
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(JSON.stringify(await fakeGh({ pullRequests: { totalCount: 1, nodes: [{ ...HEAD, title: KEY }] } }).open())).not.toContain(KEY);
  });

  it('AC-10-47: link của repo khác, host khác, không phải link PR → từ chối và không gọi gì; PR từ fork đọc được', async () => {
    const f = fakeGh({ pullRequest: PR });
    for (const url of [
      'https://github.com/team/app2/pull/7', 'https://github.com/khac/app/pull/7', 'https://github.example.test/team/app/pull/7', 'https://github.com@evil.test/team/app/pull/7',
      'https://github.com/team/app/issues/7', `${URL_PR}/files`, `${URL_PR}?x=1`, 'http://github.com/team/app/pull/7',
    ]) expect(await f.source(url), url).toEqual({ ok: false, error: 'other_repo' });
    for (const remote of ['', 'https://gitlab.com/team/app.git', 'https://bitbucket.org/team/app.git']) {
      expect([await f.source(URL_PR, remote), await f.open(remote)], remote).toEqual(Array(2).fill({ ok: false, error: 'host_unsupported' }));
    }
    expect(f.calls).toEqual([]);
    expect(await fakeGh({ pullRequest: { ...PR, isCrossRepository: true } }).source()).toMatchObject({ ok: true, source: { fork: true } });
  });

  it('link gõ khác hoa thường vẫn nhận; link trả về luôn một dạng để bản đã xem không đổi theo cách gõ', async () => {
    expect(await fakeGh({ pullRequest: PR }).source('https://GitHub.com/Team/App/pull/7/')).toMatchObject({ ok: true, source: { prUrl: URL_PR } });
  });

  it('AC-10-47: PR đã đóng hoặc đã gộp → pr_not_open; không thấy PR → no_access', async () => {
    for (const state of ['CLOSED', 'MERGED']) expect(await fakeGh({ pullRequest: { ...PR, state } }).source()).toEqual({ ok: false, error: 'pr_not_open' });
    expect(await fakeGh({ pullRequest: null }).source()).toEqual({ ok: false, error: 'no_access' });
    expect([await fakeGh(null).source(), await fakeGh(null).open()]).toEqual(Array(2).fill({ ok: false, error: 'no_access' }));
  });

  it('chỉ truy vấn, không có chữ nào của người dùng trên dòng lệnh; lỗi của `gh` về đúng mã', async () => {
    const f = fakeGh({ pullRequest: PR, pullRequests: { totalCount: 0, nodes: [] } });
    await f.source();
    await f.open();
    expect(f.calls.map((c) => c.args)).toEqual(Array(3).fill(['api', 'graphql', '--hostname=github.com', '--input=-']));
    for (const c of f.calls) expect((JSON.parse(c.stdin) as { query: string }).query).toMatch(/^query\((?![\s\S]*(?:mutation|subscription))/i);
    const out = { exitCode: 4, stderr: 'gh auth login' };
    expect([await fakeGh(null, out).source(), await fakeGh(null, out).open()]).toEqual(Array(2).fill({ ok: false, error: 'not_logged_in' }));
    expect(await readPrSource(undefined, { repo: '/r', prUrl: URL_PR, remoteUrl: REMOTE })).toEqual({ ok: false, error: 'gh_missing' });
    expect(await fakeGh({ pullRequest: { ...PR, headRefOid: 'x' } }).source()).toEqual({ ok: false, error: 'failed' });
  });
});
