// T-05-03: `workflow.preview` đủ DSL Phase 2 với `workflows/implement.yaml` thật, so với bước runner chạy (AC-05-09 engine;
// 02 §3.8 quy tắc 6, INV-08). Bản của project chép từ built-in (đổi `max_attempts` để phân biệt), commit vào repo thử, tin cậy
// rồi tạo session: bước ở Xem trước phải trùng bước trong snapshot mà runner đọc, gồm bước `policy` lõi chèn trước `pr`.
import fs from 'node:fs';
import path from 'node:path';
import type { WorkflowPreview } from '@aidev/contracts';
import { readSnapshot } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { builtInWorkflowsDir } from '../src/index.ts';
import { boot, DIR } from './project-engine.ts';

const SRC = builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) as string;
const read = (f: string) => fs.readFileSync(path.join(SRC, f), 'utf8');
const YAML = read('implement.yaml');
const CHAIN = { chain: [{ provider: 'fake', model: 'fake-large' }] };

/** `implement` của project: như built-in, `test` thử lại tối đa 2 lần thay vì 3; check `unit` khai trong `.aidev/checks.yaml`. */
function projectImplement(): Record<string, string> {
  const yaml = YAML.replace('max_attempts: 3', 'max_attempts: 2');
  expect(yaml).not.toBe(YAML);
  return {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
    [`${DIR}implement.yaml`]: yaml, [`${DIR}prompts/plan.md`]: read('prompts/plan.md'), [`${DIR}prompts/implement.md`]: read('prompts/implement.md'),
    [`${DIR}prompts/ghi-nho.md`]: read('prompts/ghi-nho.md'),
  };
}

/** Dạng bước của Xem trước dựng lại từ bước trong snapshot (cùng phép đổi `on_fail` sang camelCase của contracts). */
type SnapStep = { id: string; uses: string; when?: string; on_fail?: string | { goto: string; max_attempts: number; feedback: string } };
const asPreview = (s: SnapStep) => ({
  id: s.id,
  uses: s.uses,
  when: s.when ?? null,
  onFail: s.on_fail === undefined ? 'stop' : typeof s.on_fail === 'string' ? s.on_fail : { goto: s.on_fail.goto, maxAttempts: s.on_fail.max_attempts, feedback: s.on_fail.feedback },
});

describe('workflow.preview đủ DSL Phase 2 với implement.yaml (T-05-03)', () => {
  it('AC-05-09 (engine), INV-08: test ✕→ code, when của approve-plan, policy auto ngay trước pr; bước Xem trước trùng bước runner chạy', async () => {
    const e = await boot(projectImplement());
    await e.ok('command', 'settings.update', { agents: { roles: Object.fromEntries(['assistant', 'planner', 'implementer'].map((r) => [r, CHAIN])) } });
    const p = await e.ok<WorkflowPreview>('query', 'workflow.preview', { id: 'implement', projectId: e.projectId, source: 'project', params: {} });
    expect(p.workflow).toMatchObject({ source: 'project', configSha: e.first });
    expect(p.steps.map((s) => [s.id, s.uses, s.auto])).toEqual([
      ['plan', 'agent', false], ['approve-plan', 'approval', false], ['code', 'agent', false], ['commit', 'git.commit', false],
      ['test', 'check', false], ['approve', 'approval', false], ['policy', 'policy', true], ['pr', 'git.pr', false],
      ['ghi-nho', 'agent', false],
    ]);
    expect(p.steps.find((s) => s.id === 'test')?.onFail).toEqual({ goto: 'code', maxAttempts: 2, feedback: 'findings' });
    expect(p.steps.find((s) => s.id === 'approve-plan')).toMatchObject({ when: 'params.approvePlan', skipped: true });
    expect(p.steps.filter((s) => s.when !== null).map((s) => s.id)).toEqual(['approve-plan', 'ghi-nho']);

    // Runner: snapshot của session tạo từ đúng bản đã xem trước (cùng `withPolicySteps` của lõi khi dựng và khi đọc).
    // Bước `check` cần project đã tin cậy (F12 R2), workflow của project cần tin cậy riêng (INV-21).
    const info = await e.ok<{ configSha: string | null; commandsHash: string }>('query', 'project.trustInfo', { projectId: e.projectId });
    await e.ok('command', 'project.trust', { projectId: e.projectId, configSha: info.configSha, commandsHash: info.commandsHash });
    await e.trust('implement');
    const id = await e.create('implement', { request: 'sửa lỗi', expectedWorkflow: { source: p.workflow?.source, hash: p.workflow?.hash } });
    const db = e.engine().services.db;
    const hash = db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(id)?.h ?? '';
    const snap = readSnapshot(db, hash);
    expect(snap.source).toBe('project');
    expect(p.steps.map(({ id: sid, uses, when, onFail }) => ({ id: sid, uses, when, onFail }))).toEqual((snap.workflow.steps as SnapStep[]).map(asPreview));
    await e.cancel(id);
    expect(e.workflowErrors()).toEqual([]);
  }, 90_000);

  it('T-15-41: bản chép `implement` từ trước, chưa có bước ghi nhớ → app không tự thêm bước, cả ở Xem trước lẫn lúc chạy', async () => {
    const files = projectImplement();
    const old = (files[`${DIR}implement.yaml`] ?? '').replace(/^ {2}- id: ghi-nho\n(?: {4}.*\n?)+/m, '');
    expect(old).not.toContain('- id: ghi-nho');
    const e = await boot({ ...files, [`${DIR}implement.yaml`]: old });
    await e.ok('command', 'settings.update', { agents: { roles: Object.fromEntries(['planner', 'implementer'].map((r) => [r, CHAIN])) } });
    const p = await e.ok<WorkflowPreview>('query', 'workflow.preview', { id: 'implement', projectId: e.projectId, source: 'project', params: {} });
    expect(p.steps.map((x) => x.id).slice(-2)).toEqual(['policy', 'pr']);
    const info = await e.ok<{ configSha: string | null; commandsHash: string }>('query', 'project.trustInfo', { projectId: e.projectId });
    await e.ok('command', 'project.trust', { projectId: e.projectId, configSha: info.configSha, commandsHash: info.commandsHash });
    await e.trust('implement');
    const id = await e.create('implement', { request: 'sửa lỗi' });
    const db = e.engine().services.db;
    const hash = db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(id)?.h ?? '';
    expect((readSnapshot(db, hash).workflow.steps as SnapStep[]).at(-1)?.id).toBe('pr');
    await e.cancel(id);
  }, 90_000);
});
