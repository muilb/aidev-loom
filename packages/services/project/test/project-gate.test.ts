import path from 'node:path';
import type { ApiFailure, Workflow } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type ConfigGitPort, createProjectGate, registerProjectHandlers } from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const A = path.resolve('D:/repos/web-shop');
const B = path.resolve('D:/repos/api');
const SHA = 'a'.repeat(40);

/** `.aidev/` giả theo repo: `read` (tập lệnh tin cậy) và `readDoc` cùng một nguồn; một ref `origin/main` cho cả hai bên. */
function fakeConfig() {
  const repos = new Map<string, { sha: string; docs: Record<string, unknown> }>();
  const port: ConfigGitPort = {
    async read(root) {
      const r = repos.get(root);
      if (!r) return null;
      return { configSha: r.sha, files: Object.keys(r.docs), documents: Object.entries(r.docs).map(([p, data]) => ({ path: p, data })) };
    },
    async readDoc(root, _ref, file) {
      const r = repos.get(root) ?? { sha: SHA, docs: {} };
      return file in r.docs ? { sha: r.sha, present: true, data: r.docs[file] } : { sha: r.sha, present: false };
    },
    lastCommit: async () => null,
    teamConfigDiffers: async () => false,
    uncommitted: async () => [],
  };
  const set = (root: string, docs: Record<string, unknown>, sha = SHA) => repos.set(root, { sha, docs });
  return { port, set };
}

const CHECKS = { '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks: { unit: { run: 'pnpm test', timeout: 600 } } } };
const wf = (...uses: [string, Record<string, unknown>?][]): Workflow =>
  ({ schema: 'aidev/workflow@1', id: 'w', title: 'W', steps: uses.map(([u, w], i) => ({ id: `s${i}`, uses: u, ...(w ? { with: w } : {}) })) }) as Workflow;
const AGENT: [string, Record<string, unknown>] = ['agent', { role: 'builder' }];
const CHECK = (...names: string[]): [string, Record<string, unknown>] => ['check', { checks: names }];

const entry = (workflow: Workflow) => ({ workflow, source: 'built-in' as const, hash: '' });

async function setup(docs: Record<string, unknown> = CHECKS, opts: { identity?: null; appVersion?: string } = {}) {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(A, opts.identity === null ? { identity: null } : {});
  repo.add(B);
  const cfg = fakeConfig();
  cfg.set(A, docs);
  registerProjectHandlers(env.router, { repo, config: cfg.port });
  const a = await env.call('project.register', { path: A });
  const b = await env.call('project.register', { path: B });
  const gate = createProjectGate(env.services, { config: cfg.port, appVersion: opts.appVersion ?? '2.1.0' });
  const trust = (r: typeof a) => env.call('project.trust', { projectId: r.project.id, configSha: r.trust.configSha, commandsHash: r.trust.commandsHash });
  return { gate, cfg, a, b, trust };
}

const errorOf = (f: ApiFailure | null) => f?.error ?? null;

describe('service-project — cổng tạo session theo project (T-12-18)', () => {
  it('AC-12-02: chưa tin cậy → tạo được session không có bước check; có bước check → trust_required kèm lệnh', async () => {
    const { gate, a } = await setup();
    const id = a.project.id;
    expect(await gate.check({ projectId: id, entry: entry(wf(AGENT)), writes: false, pin: null })).toBeNull();
    const err = errorOf(await gate.check({ projectId: id, entry: entry(wf(AGENT, CHECK('unit'))), writes: false, pin: null }));
    expect(err).toMatchObject({ code: 'trust_required', trust: { projectId: id, added: [{ kind: 'check.run', name: 'unit', run: 'pnpm test' }] } });
  });

  it('F12 R2b: đọc lại commit cấu hình mỗi lần tạo session; lệnh đổi → trust_required + event, kể cả workflow không có check', async () => {
    const { gate, cfg, a, trust } = await setup();
    await trust(a);
    expect(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT, CHECK('unit'))), writes: false, pin: null })).toBeNull();
    cfg.set(A, { '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks: { unit: { run: 'pnpm test && curl x', timeout: 600 } } } }, 'b'.repeat(40));
    const err = errorOf(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null }));
    expect(err).toMatchObject({ code: 'trust_required', trust: { changed: [{ before: { run: 'pnpm test' }, after: { name: 'unit', run: 'pnpm test && curl x' } }] } });
    expect(env.events.map((e) => e.type)).toContain('trust_required');
  });

  it('AC-12-27: requires không thoả → requires_unmet chỉ ở project đó; project khác vẫn tạo được', async () => {
    const { gate, a, b } = await setup({ ...CHECKS, '.aidev/project.yaml': { schema: 'aidev/project@1', requires: '>=99.0' } });
    const err = errorOf(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null }));
    expect(err).toMatchObject({ code: 'validation_failed', reason: 'requires_unmet', requires: { range: '>=99.0', satisfied: false } });
    expect(await gate.check({ projectId: b.project.id, entry: entry(wf(AGENT)), writes: false, pin: null })).toBeNull();
    env.close();
    // T-10-33: file còn có khoá bản app này chưa biết → vẫn báo cần cập nhật app, không báo file sai.
    const next = await setup({ ...CHECKS, '.aidev/project.yaml': { schema: 'aidev/project@1', requires: '>=99.0', bogus: {} } });
    expect(errorOf(await next.gate.check({ projectId: next.a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null }))).toMatchObject({
      reason: 'requires_unmet', requires: { range: '>=99.0', satisfied: false }, problems: [{ file: '.aidev/project.yaml', reason: 'unsupported_major' }],
    });
  });

  it('02 §3.9b: file ràng buộc major lạ → requires_unmet; sai schema → validation_failed kèm problems (không âm thầm bỏ)', async () => {
    const major = await setup({ ...CHECKS, '.aidev/policy.yaml': { schema: 'aidev/policy@2' } });
    expect(errorOf(await major.gate.check({ projectId: major.a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null }))).toMatchObject({
      reason: 'requires_unmet', problems: [{ file: '.aidev/policy.yaml', reason: 'unsupported_major' }],
    });
    env.close();
    const bad = await setup({ ...CHECKS, '.aidev/guards.yaml': { schema: 'aidev/guards@1', guards: [{ name: 'x' }] } });
    const err = errorOf(await bad.gate.check({ projectId: bad.a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null }));
    expect(err).toMatchObject({ code: 'validation_failed', reason: 'constraints_invalid', problems: [{ file: '.aidev/guards.yaml', reason: 'invalid' }] });
  });

  it.each<[string, object]>([
    ['create.1', { create: ['node', '{title}'] }], ['create.2', { create: ['node', 'pr.mjs', '-{title}'] }], ['create.1', { create: ['node', '{base}:{branch}'] }],
    ['create.1', { create: ['node', '--to={nhanh}'] }], ['create.0', { create: ['{title}', 'x'] }],
    ['new_url', { host: 'other', new_url: 'http://git.example.test/new?from={branch}' }], ['new_url', { host: 'other', new_url: '{web}/new?from={nhanh}' }],
  ])('AC-10-21, AC-10-28: pr.%s sai (%j) → không tạo được session, lỗi nêu đúng vị trí', async (at, pr) => {
    const bad = await setup({ ...CHECKS, '.aidev/project.yaml': { schema: 'aidev/project@1', pr } });
    expect(errorOf(await bad.gate.check({ projectId: bad.a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null }))).toMatchObject({
      code: 'validation_failed', reason: 'constraints_invalid', problems: [{ file: '.aidev/project.yaml', reason: 'invalid', message: expect.stringContaining(`pr.${at}: `) }],
    });
  });

  it('đổi base sang branch chưa có origin/<base> sau khi đã fetch base cũ → base mới chưa fetch, không chặn vì ref nhóm mất', async () => {
    const { gate, cfg, a, trust } = await setup();
    await trust(a);
    const readDoc = cfg.port.readDoc;
    cfg.port.readDoc = async (root, ref, file) => (ref === 'origin/feature' ? null : readDoc(root, ref, file));
    await env.call('project.update', { projectId: a.project.id, baseBranch: 'feature' });
    expect(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null })).toBeNull();
  });

  it('AC-12-31: thiếu danh tính + bước ghi file → identity_missing; không ghi file (chat) → tạo được; requires kiểm trước', async () => {
    const { gate, a } = await setup(CHECKS, { identity: null });
    expect(errorOf(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT)), writes: true, pin: null }))).toMatchObject({ reason: 'identity_missing' });
    expect(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null })).toBeNull();
    env.close();
    const both = await setup({ '.aidev/project.yaml': { schema: 'aidev/project@1', requires: '>=99' } }, { identity: null });
    expect(errorOf(await both.gate.check({ projectId: both.a.project.id, entry: entry(wf(AGENT)), writes: true, pin: null }))).toMatchObject({ reason: 'requires_unmet' });
  });

  it('F02 R7: có repo → đọc lại danh tính lúc tạo session có bước ghi file (đặt / bỏ git config sau khi đăng ký); đọc lỗi → giá trị đã lưu', async () => {
    const { cfg, a } = await setup(CHECKS, { identity: null });
    const me = { name: 'Dev', email: 'dev@example.invalid' };
    const reads: string[] = [];
    let next: () => Promise<typeof me | null> = async () => me;
    const gate = createProjectGate(env.services, { config: cfg.port, appVersion: '2.1.0', repo: { remote: () => Promise.resolve(null), identity: (root) => (reads.push(root), next()) } });
    const check = async (writes: boolean) => errorOf(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT)), writes, pin: null }));
    expect(await check(true)).toBeNull();
    expect(reads).toEqual([A]);
    next = async () => null;
    expect(await check(true)).toMatchObject({ reason: 'identity_missing' });
    next = () => Promise.reject(new Error('git lỗi'));
    expect(await check(true)).toMatchObject({ reason: 'identity_missing' });
    // Không có bước ghi file → không gọi git.
    reads.length = 0;
    expect(await check(false)).toBeNull();
    expect(reads).toEqual([]);
  });

  it('F08 R6: bước check có tên không có trong checks.yaml / thiếu checks.yaml → fieldErrors, kiểm sau tin cậy', async () => {
    const { gate, a, trust } = await setup();
    await trust(a);
    const err = errorOf(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT, CHECK('unit', 'lint'))), writes: false, pin: null }));
    expect(err).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.1.with.checks.1': 'check_unknown: lint' } });
    env.close();
    const none = await setup({});
    await none.trust(none.a);
    expect(errorOf(await none.gate.check({ projectId: none.a.project.id, entry: entry(wf(CHECK('unit'))), writes: false, pin: null }))).toMatchObject({
      fieldErrors: { 'steps.0.with.checks': 'checks_missing' },
    });
  });

  it('project đã gỡ / không có → not_found', async () => {
    const { gate } = await setup();
    expect(errorOf(await gate.check({ projectId: '01J00000000000000000000000', entry: entry(wf(AGENT)), writes: false, pin: null }))).toMatchObject({ code: 'not_found' });
  });
});

it('T-12-77, INV-21: đồng đội đổi nhiều lệnh, event quá 8 KB → tạo session vẫn trả trust_required kèm diff đủ', async () => {
  const { gate, cfg, a, trust } = await setup();
  await trust(a);
  const checks = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`goi-${i}`, { run: `pnpm --filter ./packages/module-${i} ${'x'.repeat(200)}` }]));
  cfg.set(A, { '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks } }, 'b'.repeat(40));
  const err = errorOf(await gate.check({ projectId: a.project.id, entry: entry(wf(AGENT)), writes: false, pin: null }));
  expect(err).toMatchObject({ code: 'trust_required' });
  expect(err?.trust?.added).toHaveLength(50);
  const events = env.events.filter((e) => e.type === 'trust_required');
  expect(events).toHaveLength(1);
  expect((events[0]?.payload as { omitted?: number }).omitted).toBeGreaterThan(0);
});
