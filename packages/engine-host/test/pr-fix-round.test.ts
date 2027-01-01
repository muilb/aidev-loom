// T-10-42: cả vòng sửa theo góp ý trên engine thật, git thật, remote bare; `gh` giả ghi lại mọi lệnh (F10 R7, R8b, R11; INV-06, INV-12).
import type { ApiOutput } from '@aidev/contracts';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { worktreeStatus } from './helpers.ts';
import { agentStep, checksYaml, checkStep, commitStep, git, PR_STEP, put, scenario } from './check-scenario.ts';

const T = { timeout: 180_000 };
const URL_8 = 'https://github.com/team/app/pull/8';
const SECRET = `ghp_${'a1B2'.repeat(9)}`;
const page = (nodes: unknown[] = []) => ({ pageInfo: { hasPreviousPage: false }, nodes });

/** Lệnh `gh` chỉ đọc; lệnh khác là lệnh ghi lên GitHub. */
const reads = (args: readonly string[]) =>
  args[1] === 'graphql' || (args[0] === 'pr' && args[1] === 'view') || (args[0] === 'api' && !args.some((a) => a.startsWith('--method') || a.startsWith('--input') || a === '-X'));

/** Session đầu đã tạo PR 8. `onFix` chạy trong lượt sửa; `onBody` chạy lúc app đọc mô tả PR, tức là khi đã đẩy xong. */
async function reviewed(o: { onFix?: () => void; onBody?: () => void; dbOnDisk?: boolean } = {}) {
  const pr = {
    state: 'OPEN', isCrossRepository: false, headRefName: '', headRefOid: '', updatedAt: '2026-12-30T01:00:00Z', author: null, latestOpinionatedReviews: null, reviews: page(), reviewThreads: page(),
    comments: page([{ id: 'c1', body: `Thiếu b, khoá ${SECRET}, xem thêm https://github.com/team/app/pull/99`, createdAt: '2026-12-30T01:00:00Z', url: `${URL_8}#c1`, author: { __typename: 'User', login: 'binh' } }]),
  };
  const calls: { args: readonly string[]; stdin: string }[] = [];
  const s = await scenario({
    files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }), remote: true, dbOnDisk: o.dbOnDisk === true,
    workflows: { sua: [{ ...agentStep(), with: { ...agentStep().with, prompt: '{{session.request}}' } }, commitStep(), checkStep(['unit']), PR_STEP] },
    agent: (): Record<string, string> => {
      if (calls.length === 0 || pr.headRefOid === '') return { 'a.ts': 'export const a = 2;\n' };
      o.onFix?.();
      return { 'b.ts': 'export const b = 1;\n' };
    },
    gh: (args, stdin = '') => {
      calls.push({ args, stdin });
      if (args[1] === 'graphql') return JSON.stringify({ data: { rateLimit: { cost: 1, remaining: 4000, limit: 5000, resetAt: '2026-12-30T02:00:00Z' }, repository: { pullRequest: pr } } });
      if (args[0] === 'pr') return args[1] === 'create' ? `${URL_8}\n` : JSON.stringify(pr);
      if (!args[1]?.startsWith('repos/')) return undefined;
      if (reads(args)) o.onBody?.();
      return JSON.stringify({ body: 'Mô tả cũ' });
    },
  });
  // `origin` phải là địa chỉ GitHub thì app mới đọc PR; git vẫn ra repo bare ở máy.
  const bare = git(s.repo, 'config', 'remote.origin.url').replaceAll('\\', '/');
  git(s.repo, 'config', `url.${bare}.insteadOf`, 'https://github.com/team/app.git');
  git(s.repo, 'config', 'remote.origin.url', 'https://github.com/team/app.git');
  const first = await s.create('sua');
  expect(await first.settled(), s.errors.join('; ')).toBe('succeeded');
  const { branch } = first.workspace();
  pr.headRefName = branch;
  pr.headRefOid = s.remoteRef(branch);
  /** Người review đẩy thêm một commit vào branch của PR. */
  const reviewerPushes = () => {
    const other = path.join(s.root, 'máy người review');
    git(s.root, 'clone', '-q', '-b', branch, bare, other);
    put(other, { 'd.ts': 'export const d = 1;\n' });
    git(other, 'add', '-A');
    git(other, '-c', 'user.name=Bình', 'commit', '-q', '-m', 'gợi ý');
    git(other, 'push', '-q', 'origin', branch);
    return (pr.headRefOid = git(other, 'rev-parse', 'HEAD'));
  };
  const refresh = () => s.call<NonNullable<ApiOutput<'pr.feedback.refresh'>>>('command', 'pr.feedback.refresh', { sessionId: first.id });
  /** Đọc lại PR rồi giao hết góp ý như bấm "Giao sửa". */
  const give = async () => {
    const view = await refresh();
    const items = view.entries.map(({ item }) => ({ id: item.id, contentHash: item.contentHash }));
    calls.length = 0;
    const { session } = await s.call<ApiOutput<'pr.feedback.start'>>('command', 'pr.feedback.start', { sessionId: first.id, headSha: pr.headRefOid, items, frameId: '0123456789abcdef' });
    return { view, fix: s.view(session.id) };
  };
  return { ...s, bare, branch, pr, calls, reviewerPushes, give };
}

/** Mọi chữ app đã lưu: các bảng trong DB và các file dưới `AIDEV_HOME`. */
function stored(s: Pick<Awaited<ReturnType<typeof reviewed>>, 'db' | 'home'>): string {
  const tables = s.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'").all<{ name: string }>();
  const rows = tables.map(({ name }) => JSON.stringify(s.db.prepare(`SELECT * FROM "${name}"`).all()));
  const files = fs.readdirSync(s.home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8'));
  return [...rows, ...files].join('\n');
}

it('AC-10-43, AC-10-42, AC-10-34, AC-10-35: người review đẩy commit rồi giao sửa → tách từ commit đó, check chạy lại, đẩy tiếp vào cùng PR; lệnh ghi duy nhất lên GitHub là mô tả PR', T, async () => {
  const s = await reviewed();
  const theirs = s.reviewerPushes();
  const { view, fix } = await s.give();
  expect(view.foreign).toMatchObject({ count: 1, authors: [{ name: 'Bình' }], files: [{ path: 'd.ts' }] });
  expect(await fix.settled(), s.errors.join('; ')).toBe('succeeded');
  expect(fix.states('test')).toEqual(['1:passed']);
  const head = s.remoteRef(s.branch);
  expect([git(s.bare, 'rev-parse', `${head}~1`), git(s.bare, 'diff', '--name-only', theirs, head)]).toEqual([theirs, 'b.ts']);
  expect(s.prCreates).toHaveLength(1);
  expect(s.calls.filter((c) => !reads(c.args)).map((c) => c.args)).toEqual([['api', 'repos/team/app/pulls/8', '--hostname=github.com', '--method=PATCH', '--input=-', '--silent']]);

  // Góp ý có link PR 99: agent thấy chữ đó, app không gọi `gh` tới đó.
  const prompt = s.turns.at(-1)?.prompt ?? '';
  expect(prompt).toContain('pull/99');
  expect(s.calls.filter((c) => /pulls?\/99|"number":99/.test([...c.args, c.stdin].join(' ')))).toEqual([]);
  // INV-12: khoá trong góp ý không tới agent, DB, log hay mô tả PR.
  const kept = stored(s);
  expect(kept).toContain('Thiếu b, khoá');
  expect([kept, prompt, ...s.calls.map((c) => c.stdin)].filter((text) => text.includes(SECRET))).toEqual([]);
});

it('AC-10-30, INV-06: có người đẩy commit trong lúc đang sửa → không đẩy gì, commit đã sửa còn trong worktree; "Mở PR mới" → branch riêng, PR mới, branch cũ không đổi', T, async () => {
  let theirs = '';
  const s = await reviewed({ onFix: () => void (theirs = s.reviewerPushes()) });
  const { fix } = await s.give();
  expect(await fix.settled()).toBe('failed:workspace_error');
  expect(fix.states('pr')).toEqual(['1:failed:workspace_error']);
  expect(await s.call('query', 'pr.pushBlocked', { sessionId: fix.id })).toMatchObject({ reason: 'pr_head_moved' });
  const at = fix.workspace();
  const fixed = git(at.path, 'rev-parse', 'HEAD');
  expect([git(at.path, 'show', 'HEAD:b.ts'), worktreeStatus(at.path)]).toEqual(['export const b = 1;', '']);
  expect([s.remoteRef(s.branch), s.remoteRef(at.branch), s.prCreates.length]).toEqual([theirs, '', 1]);

  await s.call('command', 'session.resume', { sessionId: fix.id, newPr: true });
  await expect.poll(() => fix.states('pr').at(-1), { timeout: 90_000 }).toBe('2:passed');
  expect([s.remoteRef(s.branch), s.remoteRef(at.branch), s.prCreates.length]).toEqual([theirs, fixed, 2]);
});

it('AC-10-31: app tắt sau khi đã đẩy, trước khi ghi kết quả → chạy tiếp thì bước đạt, PR không có thêm commit, không có PR thứ hai', T, async () => {
  let reached = () => {};
  const pushed = new Promise<void>((done) => (reached = done));
  let closed = false;
  const s = await reviewed({ dbOnDisk: true, onBody: () => { if (!closed) { closed = true; reached(); } } });
  const { fix } = await s.give();
  await pushed;
  const again = s.reopen(fix.id);
  const head = s.remoteRef(s.branch);
  expect(head).toBe(git(again.workspace().path, 'rev-parse', 'HEAD'));
  expect(again.states('pr')).not.toContain('1:passed');
  await s.call('command', 'session.resume', { sessionId: fix.id });
  await expect.poll(() => again.states('pr').at(-1), { timeout: 90_000 }).toBe('2:passed');
  expect([s.remoteRef(s.branch), s.prCreates.length]).toEqual([head, 1]);
});
