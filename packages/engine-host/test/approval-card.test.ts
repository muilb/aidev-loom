// F09 trên engine thật + git thật: những gì thẻ duyệt dựa vào (R13, R16; AC-09-12, AC-09-15, AC-09-16) và worktree sau khi từ chối (AC-09-03).
import fs from 'node:fs';
import path from 'node:path';
import type { ApiOutput } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { agentStep, checkStep, checksYaml, commit, commitStep, git, scenario, type SessionView } from './check-scenario.ts';
import { worktreeStatus } from './helpers.ts';

const T = { timeout: 180_000 };
const approve = (id = 'approve') => ({ id, uses: 'approval', with: { title: 'Duyệt thay đổi', show: ['diff', 'checks'] } });
type Payload = { headSha: string | null; baseStatus: unknown };
const card = (x: SessionView) => JSON.parse(x.pending()?.p ?? 'null') as Payload;

it('AC-09-12, AC-09-03: base tiến 2 commit, xung đột ở a.ts → thẻ có số commit và tên file, vẫn chờ người; Từ chối → approval_rejected, worktree còn nguyên cả file chưa commit, không đẩy gì', T, async () => {
  const s = await scenario({
    files: () => ({}), remote: true, workflows: { duyet: [agentStep(), commitStep(), approve()] },
    agent: () => {
      // Đồng nghiệp đẩy hai commit lên main trong lúc agent đang làm.
      const other = path.join(s.root, 'đồng nghiệp');
      git(s.root, 'clone', '-q', path.join(s.root, 'remote.git'), other);
      commit(other, { 'a.ts': 'export const a = 7;\n' });
      commit(other, { 'khac.ts': 'export {};\n' });
      git(other, 'push', '-q', 'origin', 'HEAD:main');
      git(s.repo, 'fetch', '-q', 'origin');
      return { 'a.ts': 'export const a = 2;\n' };
    },
  });
  const x = await s.create('duyet');
  expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
  const ws = x.workspace();
  const head = git(ws.path, 'rev-parse', 'HEAD');
  expect(card(x)).toMatchObject({ headSha: head, baseStatus: { aheadBy: 2, conflicts: ['a.ts'] } });
  expect(x.runs('approve').map((r) => r.state)).toEqual(['running']);

  fs.writeFileSync(path.join(ws.path, 'dang-do.txt'), 'chưa commit\n');
  await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision: 'reject', comment: 'sai hướng' });
  expect(await x.settled()).toBe('failed:approval_rejected');
  expect([git(ws.path, 'rev-parse', 'HEAD'), worktreeStatus(ws.path), git(ws.path, 'branch', '--show-current')]).toEqual([head, '?? dang-do.txt', ws.branch]);
  expect(fs.readFileSync(path.join(ws.path, 'a.ts'), 'utf8')).toBe('export const a = 2;\n');
  expect(s.remoteRef(ws.branch)).toBe('');
});

it('AC-09-15, AC-09-16: lint trượt mà vẫn chạy tiếp, rồi test đạt → màn hình đọc được cả hai bước, đúng commit đang duyệt; sửa thêm một commit → kết quả cũ mang commit cũ, khác commit của thẻ', T, async () => {
  const checks = { lint: { run: 'git cat-file -e HEAD:khong-co.txt', timeout: 60 }, unit: { run: 'git --version', timeout: 60 } };
  const s = await scenario({
    files: () => checksYaml(checks),
    workflows: { duyet: [
      agentStep(), commitStep(), { ...checkStep(['lint']), id: 'lint', on_fail: 'continue' }, checkStep(['unit']), approve('duyet-1'), agentStep('them'), commitStep('commit-them'), approve('duyet-2'),
    ] },
    agent: (t) => ({ [`${t.step}.ts`]: 'export {};\n' }),
  });
  const x = await s.create('duyet');
  /** Đúng những gì thẻ đọc: bước `check` mới nhất ở `session.steps`, kết quả của lần chạy đó ở `session.checks`. */
  const shown = async () => {
    const { items } = await s.call<ApiOutput<'session.steps'>>('query', 'session.steps', { sessionId: x.id });
    return Promise.all(items.filter((i) => i.uses === 'check').map(async (i) => {
      const [run] = (await s.call<ApiOutput<'session.checks'>>('query', 'session.checks', { sessionId: x.id, stepRunId: i.lastStepRunId })).items;
      const out = run?.uses === 'check' ? run.output : null;
      return [i.stepId, i.state, out?.results.map((r) => `${r.name}:${r.status}`), out?.checkedSha];
    }));
  };
  expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
  const first = card(x).headSha;
  const both = [['lint', 'failed', ['lint:failed'], first], ['test', 'passed', ['unit:passed'], first]];
  expect(first).toBe(git(x.workspace().path, 'rev-parse', 'HEAD'));
  expect(await shown()).toEqual(both);

  await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision: 'approve' });
  await expect.poll(() => x.states('duyet-2').length, { timeout: 60_000 }).toBe(1);
  expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
  expect(card(x).headSha).toBe(git(x.workspace().path, 'rev-parse', 'HEAD'));
  expect(card(x).headSha).not.toBe(first);
  expect(await shown()).toEqual(both);
});

it('AC-09-13: thẻ `show: [diff, memory]` → có diff, memory không có gì để hiện, không báo lỗi; Duyệt không tạo commit nào', T, async () => {
  const s = await scenario({
    files: () => ({}), workflows: { duyet: [agentStep(), commitStep(), { id: 'approve', uses: 'approval', with: { title: 'Duyệt thay đổi', show: ['diff', 'memory'] } }] },
    agent: () => ({ 'a.ts': 'export const a = 2;\n' }),
  });
  const x = await s.create('duyet');
  expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
  const payload = JSON.parse(x.pending()?.p ?? '{}') as { show: unknown; headSha: string };
  expect(payload).toMatchObject({ show: ['diff', 'memory'] });
  const head = git(x.workspace().path, 'rev-parse', 'HEAD');
  expect(payload.headSha).toBe(head);
  await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision: 'approve' });
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  expect([git(x.workspace().path, 'rev-parse', 'HEAD'), worktreeStatus(x.workspace().path)]).toEqual([head, '']);
});
