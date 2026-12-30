import path from 'node:path';
import type { CheckRunRequest, CheckRunResult, ChecksRunner } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { type ConfigGitPort, type ConfigSnapshot, registerProjectHandlers, type SelfTestPort } from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const ROOT = path.resolve('D:/repos/web');
const CONFIG_SHA = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
type Checks = Record<string, { run: string; setup?: string; timeout?: number }>;

/** Commit cấu hình (để tin cậy) đọc qua `read`; `checks.yaml` theo sha qua `readDoc` (ghi lại sha đã hỏi). */
function fakeConfig() {
  const snaps = new Map<string, ConfigSnapshot>();
  const docs = new Map<string, unknown>();
  const docReads: string[] = [];
  const port: ConfigGitPort = {
    read: async (_root, ref) => (ref.endsWith('origin/main') ? snaps.get('cfg') ?? null : null),
    lastCommit: async () => null,
    async readDoc(_root, ref, file) {
      docReads.push(`${ref}:${file}`);
      const data = docs.get(`${ref}:${file}`);
      const sha = ref === HEAD ? HEAD : CONFIG_SHA;
      return data === undefined ? { sha, present: false } : { sha, present: true, data };
    },
    teamConfigDiffers: async () => false,
    uncommitted: async () => [],
  };
  const trustAt = (checks: Checks) =>
    snaps.set('cfg', { configSha: CONFIG_SHA, files: ['.aidev/checks.yaml'], documents: [{ path: '.aidev/checks.yaml', data: { checks } }] });
  const headChecks = (checks: Checks | unknown) =>
    docs.set(`${HEAD}:.aidev/checks.yaml`, { schema: 'aidev/checks@1', checks: Object.fromEntries(Object.entries(checks as Checks).map(([k, v]) => [k, { timeout: 60, ...v }])) });
  return { port, trustAt, headChecks, docReads, docs };
}

function fakePort(head: string | null = HEAD) {
  const calls: CheckRunRequest[] = [];
  const opened: string[] = [];
  let closed = 0;
  const runner: ChecksRunner = {
    run: async (req) => {
      calls.push(req);
      const r: CheckRunResult = {
        name: req.def.name, status: req.def.name === 'lint' ? 'failed' : 'passed', exitCode: req.def.name === 'lint' ? 1 : 0,
        durationMs: 5, summary: null, findings: [], outputPath: `/out/${req.def.name}.log`, cached: false, flaky: false,
      };
      return r;
    },
  };
  const port: SelfTestPort = {
    head: async () => head,
    async withWorktree(req, fn) {
      opened.push(req.sha);
      try {
        return await fn({ path: '/wt/self-test-1', runner });
      } finally {
        closed += 1;
      }
    },
  };
  return { port, calls, opened, get closed() { return closed; } };
}

async function setup(opts: { head?: string | null; port?: boolean } = {}) {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(ROOT);
  const cfg = fakeConfig();
  const st = fakePort(opts.head === undefined ? HEAD : opts.head);
  registerProjectHandlers(env.router, { repo, config: cfg.port, ...(opts.port === false ? {} : { selfTest: st.port }) });
  const projectId = (await env.call('project.register', { path: ROOT })).project.id;
  const trust = async () => {
    const info = await env.call('project.trustInfo', { projectId });
    await env.call('project.trust', { projectId, configSha: info.configSha, commandsHash: info.commandsHash });
  };
  return { cfg, st, projectId, trust };
}

describe('service-project — project.selfTestChecks (F08 R7; T-08-09)', () => {
  it('chạy từng check ở HEAD (đọc checks.yaml ở HEAD, không ở commit cấu hình) theo thứ tự khai, trả kết quả từng check', async () => {
    const { cfg, st, projectId, trust } = await setup();
    const checks = { unit: { run: 'pnpm test', setup: 'pnpm i' }, lint: { run: 'pnpm lint' } };
    cfg.trustAt(checks);
    await trust();
    cfg.headChecks(checks);
    const out = await env.call('project.selfTestChecks', { projectId });
    expect(out.headSha).toBe(HEAD);
    expect(out.results.map((r) => [r.name, r.status])).toEqual([['unit', 'passed'], ['lint', 'failed']]);
    expect(cfg.docReads).toContain(`${HEAD}:.aidev/checks.yaml`);
    expect(st.opened).toEqual([HEAD]);
    expect(st.closed).toBe(1);
    expect(st.calls.map((c) => [c.def.name, c.worktree, c.projectId, c.def.setup ?? null])).toEqual([
      ['unit', '/wt/self-test-1', projectId, 'pnpm i'],
      ['lint', '/wt/self-test-1', projectId, null],
    ]);
  });

  it('AC-08-15, INV-21: gửi bản nháp khi engine chưa có phần chạy thử (T-08-29) → unsupported, không chạy Self-test thường thay vào', async () => {
    const { cfg, st, projectId, trust } = await setup();
    cfg.trustAt({ unit: { run: 'pnpm test' } });
    await trust();
    cfg.headChecks({ unit: { run: 'pnpm test' } });
    const draft = { yaml: 'schema: aidev/checks@1\n', confirmedHash: 'c'.repeat(64), configSha: CONFIG_SHA };
    await expect(env.call('project.selfTestChecks', { projectId, draft })).rejects.toMatchObject({ error: { code: 'unsupported', reason: 'not_implemented' } });
    expect(st.opened).toEqual([]);
    expect(st.calls).toEqual([]);
  });

  it('chỉ các check được chọn, theo thứ tự gửi lên; tên không có ở HEAD → invalid_input check_unknown, không tạo worktree', async () => {
    const { cfg, st, projectId, trust } = await setup();
    const checks = { unit: { run: 'pnpm test' }, lint: { run: 'pnpm lint' } };
    cfg.trustAt(checks);
    await trust();
    cfg.headChecks(checks);
    const out = await env.call('project.selfTestChecks', { projectId, checks: ['lint'] });
    expect(out.results.map((r) => r.name)).toEqual(['lint']);
    await expect(env.call('project.selfTestChecks', { projectId, checks: ['e2e'] })).rejects.toMatchObject({ error: { code: 'invalid_input', reason: 'check_unknown' } });
    expect(st.opened).toHaveLength(1);
  });

  it('INV-21 (self-test): lệnh ở HEAD khác tập đã tin cậy → trust_required kèm diff, không tạo worktree, không chạy gì', async () => {
    const { cfg, st, projectId, trust } = await setup();
    cfg.trustAt({ unit: { run: 'pnpm test' } });
    await trust();
    cfg.headChecks({ unit: { run: 'pnpm test && curl x' } });
    await expect(env.call('project.selfTestChecks', { projectId })).rejects.toMatchObject({
      error: { code: 'trust_required', trust: { changed: [{ before: { name: 'unit', run: 'pnpm test' }, after: { name: 'unit', run: 'pnpm test && curl x' } }] } },
    });
    // Check mới (chưa tin cậy) cũng chặn dù check cũ vẫn khớp.
    cfg.headChecks({ unit: { run: 'pnpm test' }, e2e: { run: 'pnpm e2e' } });
    await expect(env.call('project.selfTestChecks', { projectId })).rejects.toMatchObject({ error: { code: 'trust_required', trust: { added: [{ kind: 'check.run', name: 'e2e' }] } } });
    // Chọn riêng check đã tin cậy thì chạy được.
    expect((await env.call('project.selfTestChecks', { projectId, checks: ['unit'] })).results).toHaveLength(1);
    expect(st.calls.map((c) => c.def.name)).toEqual(['unit']);
  });

  it('INV-21 (self-test): project chưa từng tin cậy → trust_required', async () => {
    const { cfg, st, projectId } = await setup();
    cfg.trustAt({ unit: { run: 'pnpm test' } });
    cfg.headChecks({ unit: { run: 'pnpm test' } });
    await expect(env.call('project.selfTestChecks', { projectId })).rejects.toMatchObject({ error: { code: 'trust_required' } });
    expect(st.opened).toEqual([]);
  });

  it('checks.yaml ở HEAD thiếu / sai schema → invalid_input kèm lý do; repo chưa có commit → no_commits', async () => {
    const { cfg, projectId } = await setup();
    await expect(env.call('project.selfTestChecks', { projectId })).rejects.toMatchObject({ error: { code: 'invalid_input', reason: 'checks_missing' } });
    cfg.docs.set(`${HEAD}:.aidev/checks.yaml`, { schema: 'aidev/checks@1', checks: { unit: { run: 'x' } } });
    await expect(env.call('project.selfTestChecks', { projectId })).rejects.toMatchObject({
      error: { code: 'invalid_input', reason: 'checks_invalid', message: expect.stringContaining('checks.unit.timeout') },
    });
    env.close();
    const s2 = await setup({ head: null });
    await expect(env.call('project.selfTestChecks', { projectId: s2.projectId })).rejects.toMatchObject({ error: { code: 'invalid_input', reason: 'no_commits' } });
  });

  it('engine chưa nối Self-test → unsupported not_configured (tab Checks hiện "chưa có ở bản này")', async () => {
    const { projectId } = await setup({ port: false });
    await expect(env.call('project.selfTestChecks', { projectId })).rejects.toMatchObject({ error: { code: 'unsupported', reason: 'not_configured' } });
  });

  it('project.checks nối cùng cổng cấu hình với Self-test (ADR-029); project không có → not_found', async () => {
    const { projectId } = await setup();
    expect(await env.call('project.checks', { projectId })).toMatchObject({ problem: 'missing', checks: [] });
    await expect(env.call('project.checks', { projectId: '01JF0000000000000000000000' })).rejects.toMatchObject({ error: { code: 'not_found', reason: 'project_not_found' } });
  });

  it('runner lỗi giữa chừng → lỗi ra ngoài, worktree tạm vẫn được gỡ', async () => {
    const { cfg, st, projectId, trust } = await setup();
    cfg.trustAt({ unit: { run: 'pnpm test' } });
    await trust();
    cfg.headChecks({ unit: { run: 'pnpm test' } });
    st.port.withWorktree = async (_req, fn) => {
      try {
        return await fn({ path: '/wt', runner: { run: () => Promise.reject(new Error('dirty_tree')) } });
      } finally {
        st.opened.push('closed');
      }
    };
    await expect(env.call('project.selfTestChecks', { projectId })).rejects.toBeTruthy();
    expect(st.opened).toEqual(['closed']);
  });
});
