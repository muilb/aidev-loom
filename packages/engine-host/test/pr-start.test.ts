// Session bắt đầu từ một PR (F10 R18, T-10-57): engine thật, git thật, remote bare có `refs/pull/7/head`. Phần đọc GitHub (T-10-58) là bản giả.
import path from 'node:path';
import type { SessionDetail, WorkspacePin } from '@aidev/contracts';
import { runtimeOf } from '@aidev/kernel';
import { expect, it } from 'vitest';
import { boot, commit, DIR, FIX, flow, git } from './project-engine.ts';

const T = { timeout: 90_000 };
const checks = (run: string) => `schema: aidev/checks@1\nchecks:\n  unit: { run: "${run}", timeout: 60 }\n`;
const KIEM = ['schema: aidev/workflow@1', 'id: kiem', 'title: Kiểm', 'workspace: worktree', 'steps:', '  - { id: unit, uses: check, with: { checks: [unit] } }', ''].join('\n');
const PR_FILES = {
  'pr.txt': 'của PR', [`${DIR}fix.yaml`]: flow('fix', 'Bản của PR', { prompt: 'p.md' }), [`${DIR}p.md`]: 'chữ của PR', '.aidev/checks.yaml': checks('exit 1'),
};

/** Branch base của project là `main`; PR nhắm tới `release`, nơi có `.aidev/` khác nữa. */
async function setup() {
  const t = await boot({ ...FIX, '.aidev/checks.yaml': checks('git ls-files --error-unmatch pr.txt') }, { workflows: { 'kiem.yaml': KIEM } });
  const release = t.push({ [`${DIR}fix.yaml`]: flow('fix', 'Bản release', { prompt: 'p.md' }), '.aidev/checks.yaml': checks('exit 2') }, 'release');
  const bare = path.join(path.dirname(t.repo), 'r.git');
  const author = path.join(path.dirname(t.repo), 'tác giả');
  git(path.dirname(t.repo), 'clone', '-q', '-b', 'release', bare, author);
  const head = (files: Record<string, string>) => {
    const sha = commit(author, files);
    git(author, 'push', '-q', '-f', 'origin', 'HEAD:refs/pull/7/head');
    return sha;
  };
  const first = head(PR_FILES);
  const other = path.join(path.dirname(t.repo), 'người khác');
  git(path.dirname(t.repo), 'clone', '-q', '-b', 'release', bare, other);
  commit(other, { 'khac.txt': 'x' });
  git(other, 'push', '-q', 'origin', 'release');
  const rt = runtimeOf(t.engine().services);
  if (!rt) throw new Error('engine chưa gắn runtime');
  rt.prSource = {
    async open({ fromPr: { prUrl, headSha, cardId } }) {
      const { attachment } = await t.ok<{ attachment: { id: string } }>('command', 'attachment.add', { name: 'pr.txt', data: new TextEncoder().encode('chữ của PR') });
      return { target: { prUrl, number: 7, headSha, targetBranch: 'release', fork: false, ...(cardId && { cardId }) }, check: () => undefined, keep: () => attachment.id };
    },
  };
  const from = (headSha = first) => ({ fromPr: { prUrl: 'https://github.com/a/b/pull/7', headSha, contentHash: '0'.repeat(64), excluded: [] } });
  const row = (id: string) => {
    const r = t.engine().services.db.prepare('SELECT workspace_pin_json AS p, workspace_json AS w FROM sessions WHERE id = ?').get<{ p: string; w: string | null }>(id);
    return { pin: JSON.parse(r?.p ?? 'null') as WorkspacePin, ws: JSON.parse(r?.w ?? 'null') as { path: string; baseSha: string } | null };
  };
  const done = async (id: string) => {
    await expect.poll(() => t.state(id), { timeout: 40_000 }).toMatch(/succeeded|failed/);
    return t.state(id);
  };
  await t.trust();
  const { configSha, commandsHash } = await t.ok<{ configSha: string; commandsHash: string }>('query', 'project.trustInfo', { projectId: t.projectId });
  await t.ok('command', 'project.trust', { projectId: t.projectId, configSha, commandsHash });
  const refs = () => git(t.repo, 'for-each-ref', '--format=%(refname)', 'refs/aidev');
  return { ...t, release, first, head, from, row, done, refs };
}

it('AC-10-45, AC-10-46: code ở commit cuối của PR, so với điểm rẽ; workflow và prompt là bản ở branch base của project', T, async () => {
  const t = await setup();
  await t.ok('command', 'settings.update', { security: { readScope: 'unrestricted' } });
  const id = await t.create('fix', t.from());
  // Session từ PR chỉ đọc trong thư mục của nó, dù cài đặt cho đọc rộng hơn.
  const scope = (session: string) => {
    const r = t.engine().services.db.prepare('SELECT w.policy_json AS p FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?').get<{ p: string }>(session);
    return (JSON.parse(r?.p ?? '{}') as { readScope?: { readScope: string } }).readScope;
  };
  expect(scope(id)).toEqual({ readScope: 'worktree', readAllow: [] });
  expect(scope(await t.create('fix'))).toMatchObject({ readScope: 'unrestricted' });
  expect(t.row(id).pin).toMatchObject({
    baseSha: t.release, baseBranch: 'release', baseRef: 'origin/release', lfs: false, submodules: false,
    fromPr: { number: 7, headSha: t.first, targetBranch: 'release', configSha: git(t.repo, 'rev-parse', 'origin/main') },
  });
  const session = await t.ok<SessionDetail>('query', 'session.get', { sessionId: id });
  expect(session.attachments).toMatchObject([{ kind: 'text', name: 'pr.txt' }]);
  expect(session.fromPr).toEqual({ prUrl: t.from().fromPr.prUrl, number: 7, headSha: t.first });
  // Mở từ thẻ (F17 R21b, T-10-73): session trả lại mã thẻ để "Chạy lại".
  const cardId = '01J0000000000000000000000C';
  const onCard = await t.create('fix', { fromPr: { ...t.from().fromPr, cardId } });
  expect((await t.ok<SessionDetail>('query', 'session.get', { sessionId: onCard })).fromPr).toEqual({ ...session.fromPr, cardId });
  const snap = t.snapshot(id);
  expect([snap.source, snap.title, JSON.stringify(snap.prompts)]).toEqual(['project', 'Bản 1', expect.stringContaining('nội dung 1')]);
  expect(await t.done(id)).toBe('succeeded');
  const { ws } = t.row(id);
  if (!ws) throw new Error('chưa có worktree');
  expect(git(ws.path, 'rev-parse', 'HEAD')).toBe(t.first);
  // Phần agent xem chỉ gồm file PR đổi, không có `khac.txt` của người khác trên `release`.
  expect(git(ws.path, '-c', 'core.quotePath=false', 'diff', '--name-only', ws.baseSha, 'HEAD').split('\n').sort()).toEqual(Object.keys(PR_FILES).sort());
});

it('AC-10-46: bước check chạy lệnh ở branch base của project trên code của PR, không chạy lệnh PR đã sửa', T, async () => {
  const t = await setup();
  const id = await t.create('kiem', t.from());
  expect(await t.done(id)).toBe('succeeded');
});

it('AC-10-48: PR có commit mới lúc bấm → pr_head_moved, không tạo session; commit mới sau khi tạo → session vẫn xem bản cũ', T, async () => {
  const t = await setup();
  const id = await t.create('fix', t.from());
  const next = t.head({ 'pr.txt': 'bản hai' });
  expect(await t.blocked('fix', t.from())).toMatchObject({ code: 'conflict', reason: 'pr_head_moved' });
  expect(await t.done(id)).toBe('succeeded');
  expect(git(t.row(id).ws?.path ?? '', 'rev-parse', 'HEAD')).toBe(t.first);
  expect(await t.blocked('fix', { ...t.from(next), base: { kind: 'local', branch: 'main' } })).toMatchObject({ code: 'invalid_input' });
  // Workflow không có worktree: agent sẽ đọc thư mục của dev mà người dùng tưởng là code của PR.
  expect(await t.blocked('xem', t.from(next))).toMatchObject({ code: 'validation_failed', reason: 'from_pr_needs_worktree' });
});

it('R20: không tách ra session khác, kể cả lúc xem tin cậy; dọn worktree thì bỏ ref của PR không còn session nào cần', T, async () => {
  const t = await setup();
  const [a, b] = [await t.create('fix', t.from()), await t.create('fix', t.from())];
  await t.done(a);
  await t.done(b);
  expect(await t.blocked('', { sessionId: a }, 'session.fork')).toMatchObject({ code: 'validation_failed', reason: 'fork_from_pr' });
  expect((await t.send('query', 'workflow.trustInfo', { projectId: t.projectId, id: 'fix', forkFrom: a })).error).toMatchObject({ reason: 'fork_from_pr' });
  const next = t.head({ 'pr.txt': 'bản hai' });
  const c = await t.create('fix', t.from(next));
  await t.done(c);
  const clean = async (id: string) => {
    t.engine().services.db.prepare('UPDATE sessions SET ended_at = 1 WHERE id = ?').run(id);
    const out = await t.ok<{ items: { sessionId: string; removed: boolean }[] }>('command', 'project.cleanupWorktrees', { projectId: t.projectId, olderThanDays: 1, dryRun: false });
    expect(out.items).toMatchObject([{ sessionId: id, removed: true }]);
  };
  const [old, fresh] = [`refs/aidev/pr/${t.first}`, `refs/aidev/pr/${next}`];
  expect(t.refs().split('\n').sort()).toEqual([old, fresh].sort());
  await clean(a);
  expect(t.refs().split('\n').sort()).toEqual([old, fresh].sort());
  await clean(b);
  expect(t.refs()).toBe(fresh);
});
