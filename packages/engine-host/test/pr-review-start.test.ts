// Bắt đầu session từ một PR qua `session.create` thật (F10 R19, R20; T-10-58): engine thật, git thật, `gh` giả trả đúng dạng GitHub.
// Remote ghi trong cấu hình là link GitHub; `insteadOf` đưa mọi lệnh fetch về remote bare trên máy.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { composePrReview, type PrReviewDraft, prReviewHashInput, type ProcessResult } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { echoScript } from '../src/index.ts';
import { boot, commit, FIX, git } from './project-engine.ts';

const T = { timeout: 90_000 };
const WEB = 'https://github.com/team/app';
const PR_URL = `${WEB}/pull/7`;
const wf = (id: string, step: string, more: string[] = []) => ['schema: aidev/workflow@1', `id: ${id}`, `title: ${id}`, 'workspace: worktree', ...more, 'steps:', `  - ${step}`, ''].join('\n');
const WORKFLOWS = {
  'doc.yaml': wf('doc', '{ id: s, uses: agent, with: { role: planner, profile: read-only, prompt: "Xem PR. {{session.request}}" } }', ['input: { request: required }']),
  'ghi.yaml': wf('ghi', '{ id: s, uses: agent, with: { role: implementer, profile: workspace-write, prompt: "Sửa. {{session.request}}" } }'),
  'kiem.yaml': wf('kiem', '{ id: unit, uses: check, with: { checks: [unit] } }'),
};
const user = (login: string) => ({ __typename: 'User', login });
const page = <N>(nodes: N[]) => ({ pageInfo: { hasPreviousPage: false }, nodes });

async function setup() {
  const prompts: string[] = [];
  const pr = { headRefOid: '', isCrossRepository: false, body: 'Tính lại tổng giỏ hàng.', changedFiles: 1 };
  // Như bộ đọc thật: lượt đầu hỏi PR, lượt hai hỏi `.gitmodules`, `.gitattributes` ở commit cuối (repo này không có cả hai).
  const sent: { args: string; body: Record<string, unknown> }[] = [];
  const gh = {
    run: (_cwd: string, args: readonly string[], opts: { stdin?: string } = {}) => {
      const reply = (out: object) => Promise.resolve<ProcessResult>({ outcome: 'exited', exitCode: 0, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', stdout: JSON.stringify(out) });
      if (args.includes('--method=POST')) {
        sent.push({ args: args.join(' '), body: JSON.parse(opts.stdin ?? '') as Record<string, unknown> });
        return reply({ html_url: `${PR_URL}#pullrequestreview-1` });
      }
      if ((opts.stdin ?? '').includes('viewer')) return reply({ data: { viewer: { login: 'an' }, repository: { pullRequest: { state: 'OPEN', headRefOid: pr.headRefOid, commits: { totalCount: 1, nodes: [{ commit: { oid: pr.headRefOid } }] } } } } });
      const pullRequest = {
        number: 7, title: 'Sửa giỏ hàng', isDraft: false, author: user('an'), state: 'OPEN', updatedAt: '2026-12-30T01:00:00Z', headRefName: 'nhanh', baseRefName: 'main',
        files: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ path: 'gio.js' }] }, commits: { totalCount: 1 }, latestOpinionatedReviews: { nodes: [] }, reviews: page([]), comments: page([]), reviewThreads: page([]), ...pr,
      };
      const repository = (opts.stdin ?? '').includes('object(expression:') ? { submodules: null, attributes: null } : { pullRequest };
      return reply({ data: { repository } });
    },
  };
  const t = await boot({ ...FIX, '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n' }, {
    workflows: WORKFLOWS, gh, script: (input) => (prompts.push(input.prompt), echoScript(input)),
  });
  const root = path.dirname(t.repo);
  const bare = path.join(root, 'r.git');
  const author = path.join(root, 'tác giả');
  git(root, 'clone', '-q', bare, author);
  pr.headRefOid = commit(author, { 'gio.js': 'export const tong = 1;\n' });
  git(author, 'push', '-q', '-f', 'origin', 'HEAD:refs/pull/7/head');
  git(t.repo, 'config', `url.${bare}.insteadOf`, WEB);
  git(t.repo, 'config', 'remote.origin.url', WEB);
  await t.trust();
  const { configSha, commandsHash } = await t.ok<{ configSha: string; commandsHash: string }>('query', 'project.trustInfo', { projectId: t.projectId });
  await t.ok('command', 'project.trust', { projectId: t.projectId, configSha, commandsHash });
  /** Người dùng mở màn chọn rồi bấm Bắt đầu với đúng bản đang hiện. */
  const from = async (over: object = {}) => {
    const view = await t.ok<{ ok: boolean; source: { headSha: string }; contentHash: string }>('query', 'pr.source', { projectId: t.projectId, prUrl: PR_URL });
    expect(view, JSON.stringify(view)).toMatchObject({ ok: true });
    return { request: 'Review PR #7', fromPr: { prUrl: PR_URL, headSha: view.source.headSha, contentHash: view.contentHash, excluded: [], ...over } };
  };
  const drafts = () => t.engine().services.db.prepare('SELECT COUNT(*) AS n FROM session_inputs').get<{ n: number }>()?.n;
  const done = async (id: string) => {
    await expect.poll(() => t.state(id), { timeout: 40_000 }).toMatch(/succeeded|failed/);
    return t.state(id);
  };
  const add = async (name: string, chars: number) => (await t.ok<{ attachment: { id: string } }>('command', 'attachment.add', { name, data: new TextEncoder().encode('a'.repeat(chars)) })).attachment.id;
  /** Số bản nháp engine đang giữ trên đĩa. */
  const held = () => { const dir = path.join(t.home, 'tmp', 'attachments'); return fs.existsSync(dir) ? fs.readdirSync(dir).length : 0; };
  return { ...t, sent, prompts, pr, from, drafts, done, add, held };
}

it('AC-10-49: agent nhận đúng file chữ của PR, trong khung dữ liệu, sau yêu cầu của người dùng', T, async () => {
  const t = await setup();
  const id = await t.create('doc', await t.from());
  expect(await t.done(id), t.errors.join('; ')).toBe('succeeded');
  const prompt = t.prompts.at(-1) ?? '';
  expect(prompt).toContain('Xem PR. Review PR #7');
  expect(prompt).toMatch(/<data source="attachment" name="pull-request-7\.txt">\nPull request to look at\./);
  // Khung dữ liệu của lõi đổi `>` thành `&gt;` ở mọi file đính kèm, kể cả câu dẫn của file này, nên agent vẫn đọc nhất quán.
  for (const part of ['[Pull request #7] "Sửa giỏ hàng" by "an", into "main"', 'Description:\n&gt; Tính lại tổng giỏ hàng.']) expect(prompt).toContain(part);
  expect(t.drafts()).toBe(1);
  const detail = await t.ok<{ attachments?: { name: string; kind: string }[] }>('query', 'session.get', { sessionId: id });
  expect(detail.attachments).toMatchObject([{ name: 'pull-request-7.txt', kind: 'text' }]);
});

it('AC-10-57, INV-10 (T-10-64): session từ PR xong → chỉ lệnh của màn hình mới đăng; đúng một lệnh, gắn vào dòng PR đổi, theo ngôn ngữ app', T, async () => {
  const t = await setup();
  const id = await t.create('doc', await t.from());
  await t.done(id); // kết thúc cách nào cũng được: chỉ cần không còn chạy
  const db = t.engine().services.db;
  const run = db.prepare('SELECT id FROM step_runs WHERE session_id = ?').get<{ id: string }>(id)?.id ?? '';
  const add = (fid: string, line: number) => db.prepare(`INSERT INTO findings (id, session_id, fingerprint, file, line, severity, message, source, state, first_seen_run, last_seen_run, created_at, updated_at)
    VALUES (?, ?, ?, 'gio.js', ?, 'major', 'Thiếu test', 'review', 'open', ?, ?, 1, 1)`).run(fid, id, fid, line, run, run);
  add(`01J${'1'.padStart(23, '0')}`, 1);
  add(`01J${'2'.padStart(23, '0')}`, 9);
  const d = await t.ok<PrReviewDraft>('query', 'pr.review.draft', { sessionId: id });
  expect(d).toMatchObject({ account: 'an', state: 'open', newCommits: 0, diff: { 'gio.js': [[1, 1]] } });
  expect(t.sent).toEqual([]);
  const items = d.items.map((i) => ({ ...i, text: i.message }));
  const locale = (await t.ok<{ general: { language: 'vi' | 'ja' } }>('query', 'settings.get', {})).general.language;
  const shown = composePrReview({ items, summary: '', account: 'an', locale, postId: d.postId, diff: d.diff ?? {} });
  const previewHash = createHash('sha256').update(prReviewHashInput(shown), 'utf8').digest('hex');
  await t.ok('command', 'pr.review.post', { sessionId: id, items: items.map((i) => ({ id: i.id, text: i.text })), summary: '', postId: d.postId, previewHash });
  expect(t.sent).toEqual([{ args: 'api repos/team/app/pulls/7/reviews --hostname=github.com --method=POST --input=-', body: { commit_id: t.pr.headRefOid, event: 'COMMENT', body: shown.body, comments: [{ path: 'gio.js', line: 1, side: 'RIGHT', body: '**major**: Thiếu test' }] } }]);
});

it('AC-10-52: workflow ghi file bị từ chối; workflow có check thiếu đồng ý bị từ chối, PR từ fork cũng vậy; không giữ file nào', T, async () => {
  const t = await setup();
  expect(await t.blocked('ghi', await t.from())).toMatchObject({ code: 'validation_failed', reason: 'pr_workflow_writes_files' });
  expect(await t.blocked('kiem', await t.from())).toMatchObject({ code: 'validation_failed', reason: 'pr_checks_not_allowed' });
  t.pr.isCrossRepository = true;
  expect(await t.blocked('kiem', await t.from({ allowChecks: true }))).toMatchObject({ code: 'validation_failed', reason: 'pr_fork_checks' });
  t.pr.isCrossRepository = false;
  // PR đổi nhiều file hơn app đọc được: đồng ý rồi vẫn không chạy check (T-10-70).
  t.pr.changedFiles = 1001;
  expect(await t.blocked('kiem', await t.from({ allowChecks: true }))).toMatchObject({ code: 'validation_failed', reason: 'pr_files_incomplete' });
  t.pr.changedFiles = 1;
  expect(t.drafts()).toBe(0);
  const id = await t.create('kiem', { fromPr: (await t.from({ allowChecks: true })).fromPr });
  expect(await t.done(id), t.errors.join('; ')).toBe('succeeded');
});

it('R19: nội dung PR đổi sau lúc xem → pr_content_changed, không tạo session', T, async () => {
  const t = await setup();
  const seen = await t.from();
  t.pr.body = 'Mô tả đã sửa.';
  expect(await t.blocked('doc', seen)).toMatchObject({ code: 'conflict', reason: 'pr_content_changed' });
});

it('R19, T-10-68: 5 file chữ của người dùng kèm file của PR thì tạo được; tổng quá 120 000 ký tự thì từ chối và bỏ bản nháp của PR', T, async () => {
  const t = await setup();
  const five = await Promise.all([1, 2, 3, 4, 5].map((n) => t.add(`ghi-chu-${n}.txt`, 100)));
  const id = await t.create('doc', { ...(await t.from()), attachments: five });
  expect(await t.done(id), t.errors.join('; ')).toBe('succeeded');
  const detail = await t.ok<{ attachments?: { name: string }[] }>('query', 'session.get', { sessionId: id });
  expect(detail.attachments?.map((a) => a.name)).toEqual([...[1, 2, 3, 4, 5].map((n) => `ghi-chu-${n}.txt`), 'pull-request-7.txt']);
  expect(t.held()).toBe(0);

  // Sáu file của người dùng thì vẫn bị chặn: dấu của file PR không nới trần cho file khác.
  const six = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => t.add(`them-${n}.txt`, 10)));
  expect(await t.blocked('doc', { ...(await t.from()), attachments: six })).toMatchObject({ reason: 'too_many_texts' });
  expect(t.held()).toBe(6);

  const big = [await t.add('lon-1.txt', 60_000), await t.add('lon-2.txt', 60_000)];
  expect(await t.blocked('doc', { ...(await t.from()), attachments: big })).toMatchObject({ reason: 'too_much_text' });
  // Còn đúng các bản nháp của người dùng; bản nháp của PR đã bỏ.
  expect(t.held()).toBe(8);
  expect(t.drafts()).toBe(6);
});
