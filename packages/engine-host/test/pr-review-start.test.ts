// Bắt đầu session từ một PR qua `session.create` thật (F10 R19, R20; T-10-58): engine thật, git thật, `gh` giả trả đúng dạng GitHub.
// Remote ghi trong cấu hình là link GitHub; `insteadOf` đưa mọi lệnh fetch về remote bare trên máy.
import path from 'node:path';
import type { ProcessResult } from '@aidev/contracts';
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
  const pr = { headRefOid: '', isCrossRepository: false, body: 'Tính lại tổng giỏ hàng.' };
  const gh = {
    run: () => Promise.resolve<ProcessResult>({
      outcome: 'exited', exitCode: 0, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object',
      stdout: JSON.stringify({ data: { repository: { pullRequest: {
        number: 7, title: 'Sửa giỏ hàng', isDraft: false, author: user('an'), state: 'OPEN', updatedAt: '2026-12-30T01:00:00Z', headRefName: 'nhanh', baseRefName: 'main', changedFiles: 1, commits: { totalCount: 1 },
        latestOpinionatedReviews: { nodes: [] }, reviews: page([]), comments: page([]), reviewThreads: page([]), ...pr,
      } } } }),
    }),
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
  return { ...t, prompts, pr, from, drafts, done };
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

it('AC-10-52: workflow ghi file bị từ chối; workflow có check thiếu đồng ý bị từ chối, PR từ fork cũng vậy; không giữ file nào', T, async () => {
  const t = await setup();
  expect(await t.blocked('ghi', await t.from())).toMatchObject({ code: 'validation_failed', reason: 'pr_workflow_writes_files' });
  expect(await t.blocked('kiem', await t.from())).toMatchObject({ code: 'validation_failed', reason: 'pr_checks_not_allowed' });
  t.pr.isCrossRepository = true;
  expect(await t.blocked('kiem', await t.from({ allowChecks: true }))).toMatchObject({ code: 'validation_failed', reason: 'pr_fork_checks' });
  t.pr.isCrossRepository = false;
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
