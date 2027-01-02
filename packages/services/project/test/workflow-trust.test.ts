// T-05-11 (F12 R2d, INV-21; F05 AC-05-17 phần `service-project`): tập file workflow đã tin cậy trong JSON của project và cổng tạo
// session. File đọc qua cổng giả; git thật ở `engine-host/test/workflow-trust.test.ts`.
import path from 'node:path';
import type { ApiFailure, Workflow, WorkflowTrustFile } from '@aidev/contracts';
import type { WorkflowEntry } from '@aidev/kernel';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ConfigGitPort, createProjectGate, createProjectStore, grantWorkflowTrust, registerProjectHandlers, type WorkflowFileRead, workflowFileTrust, type WorkflowFilesPort,
} from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => env?.close());

const A = path.resolve('D:/repos/web-shop');
const SHA = 'a'.repeat(40);
const AT = 'c'.repeat(40);
const h = (n: number) => n.toString(16).padStart(64, '0');
const file = (kind: 'workflow' | 'prompt', name: string, n: number): WorkflowTrustFile => ({ kind, path: `.aidev/workflows/${name}`, sha256: h(n) });
const FIX = [file('workflow', 'fix.yaml', 1), file('prompt', 'a.md', 2)];
const wf = (uses = 'agent'): Workflow => ({ schema: 'aidev/workflow@1', id: 'fix', title: 'W', steps: [{ id: 's', uses, ...(uses === 'check' ? { with: { checks: ['unit'] } } : {}) }] }) as Workflow;

const entry = (over: Partial<WorkflowEntry> = {}): WorkflowEntry => ({ workflow: wf(), source: 'project', hash: h(1), configAt: AT, ...over });

async function setup(o: { docs?: Record<string, unknown>; port?: WorkflowFilesPort | null } = {}) {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(A);
  const docs = o.docs ?? { '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks: { unit: { run: 'pnpm test', timeout: 600 } } } };
  const config: ConfigGitPort = {
    read: async () => ({ configSha: SHA, files: Object.keys(docs), documents: Object.entries(docs).map(([p, data]) => ({ path: p, data })) }),
    readDoc: async (_r, _ref, f) => (f in docs ? { sha: SHA, present: true, data: docs[f] } : { sha: SHA, present: false }),
    lastCommit: async () => null, teamConfigDiffers: async () => false, uncommitted: async () => [],
  };
  registerProjectHandlers(env.router, { repo, config });
  const reg = await env.call('project.register', { path: A });
  const projectId = reg.project.id;
  const state: { files: readonly WorkflowFileRead[]; asked: unknown[]; during: () => void } = { files: FIX, asked: [], during: () => {} };
  const port: WorkflowFilesPort = {
    async read(req) {
      state.asked.push(req);
      await Promise.resolve();
      state.during();
      return state.files;
    },
  };
  const gate = createProjectGate(env.services, { config, appVersion: '2.1.0', ...(o.port === null ? {} : { workflows: o.port ?? port }) });
  const check = async (over: Partial<WorkflowEntry> = {}) => ((await gate.check({ projectId, entry: entry(over), writes: false, pin: null })) as ApiFailure | null)?.error ?? null;
  const grant = (files: readonly WorkflowTrustFile[] = FIX, root = A) => grantWorkflowTrust(env.services, { projectId, root, id: 'fix', configSha: AT, files });
  const trustCommands = () => env.call('project.trust', { projectId, configSha: reg.trust.configSha, commandsHash: reg.trust.commandsHash });
  const store = createProjectStore(env.db);
  const saved = () => store.get(projectId)?.meta.trustedWorkflowFiles;
  const granted = () => env.events.filter((e) => e.type === 'trust_granted' && 'workflow' in (e.payload as object));
  return { gate, state, check, grant, trustCommands, store, saved, granted, projectId };
}
const part = (e: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['check']>>) => e?.trust?.workflow?.files.map((f) => [f.path.split('/').at(-1), f.reason]);

describe('service-project — tin cậy workflow theo nội dung (T-05-11)', () => {
  it('AC-05-17 (một phần: cổng), INV-21: project trusted vẫn phải tin cậy workflow; tin cậy xong thì qua; workflow không phải của project không bị hỏi', async () => {
    const t = await setup();
    await t.trustCommands();
    expect(await t.check()).toMatchObject({
      code: 'trust_required',
      trust: { projectId: t.projectId, added: [], changed: [], removed: [], workflow: { id: 'fix', configSha: AT, files: [{ kind: 'workflow', path: '.aidev/workflows/fix.yaml', reason: 'new' }, { kind: 'prompt', reason: 'new' }] } },
    });
    expect(t.state.asked).toEqual([{ projectId: t.projectId, entry: entry(), sha: AT }]);
    for (const source of ['built-in', 'user'] as const) expect(await t.check({ source })).toBeNull();
    expect(t.state.asked).toHaveLength(1);
    t.grant();
    expect(await t.check()).toBeNull();
    // Không đổi trạng thái tin cậy lệnh của project.
    expect((await env.call('projects.list', {})).items[0]?.project.trust).toEqual({ state: 'trusted' });
  });

  it('INV-21: từng file lệch, mới, không đọc được đều chặn; chưa tin cậy và không đọc được là hai lý do khác nhau', async () => {
    const t = await setup();
    t.grant();
    const [w, p] = FIX as [WorkflowTrustFile, WorkflowTrustFile];
    const cases: [readonly WorkflowFileRead[], unknown][] = [
      [[{ ...w, sha256: h(9) }, p], [['fix.yaml', 'changed']]],
      [[w, { ...p, sha256: h(9) }], [['a.md', 'changed']]],
      [[w, p, file('prompt', 'b.md', 2)], [['b.md', 'new']]],
      [[w, { ...p, sha256: null }], [['a.md', 'unreadable']]],
      [[{ ...w, sha256: null }, p], [['fix.yaml', 'unreadable']]],
      // Cùng đường dẫn mà khác loại là hai thứ khác nhau: mã của YAML đã parse và mã của byte không so với nhau.
      [[w, { ...p, kind: 'prompt', path: w.path, sha256: w.sha256 }], [['fix.yaml', 'new']]],
      [[], [['workflows', 'unreadable']]],
      [[p], [['workflows', 'unreadable']]],
    ];
    for (const [files, want] of cases) {
      t.state.files = files;
      const e = await t.check();
      expect(part(e), JSON.stringify(files)).toEqual(want);
      expect(e?.message.includes('không đọc được đủ')).toBe(JSON.stringify(want).includes('unreadable'));
    }
    t.state.files = FIX;
    expect(await t.check()).toBeNull();
  });

  it('INV-21: đọc lỗi hoặc chưa nối cổng → chặn; thiếu commit đã tra → ném, không cho qua', async () => {
    const t = await setup({ port: { read: () => Promise.reject(new Error('git lỗi')) } });
    t.grant();
    expect(part(await t.check())).toEqual([['workflows', 'unreadable']]);
    const { configAt: _at, ...unknown } = entry();
    await expect(t.gate.check({ projectId: t.projectId, entry: unknown, writes: false, pin: null })).rejects.toThrow(/thiếu commit/);
    env.close();
    const none = await setup({ port: null });
    none.grant();
    expect(part(await none.check())).toEqual([['workflows', 'unreadable']]);
  });

  it('02 §13: tin cậy lệnh kiểm trước, rồi workflow, rồi requires; project untrusted không có bước check vẫn phải tin cậy workflow', async () => {
    const t = await setup({ docs: { '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks: { unit: { run: 'x', timeout: 600 } } }, '.aidev/project.yaml': { schema: 'aidev/project@1', requires: '>=99' } } });
    const withCheck = await t.check({ workflow: wf('check') });
    expect(withCheck?.trust).toMatchObject({ added: [{ name: 'unit' }] });
    expect(withCheck?.trust?.workflow).toBeUndefined();
    expect(part(await t.check())).toEqual([['fix.yaml', 'new'], ['a.md', 'new']]);
    t.grant();
    expect(await t.check()).toMatchObject({ code: 'validation_failed', reason: 'requires_unmet' });
  });

  it('đọc ở base đã chốt; base chọn cho workflow không có worktree cũng vậy', async () => {
    const t = await setup();
    const pinned = 'd'.repeat(40);
    const gate = createProjectGate(env.services, {
      workflows: { read: async (r) => (t.state.asked.push(r.sha), FIX) },
      workspace: {
        namespace: async () => 'dev', namespaceTaken: async () => null, brokenRecord: async () => null, resolveBase: async () => ({ baseSha: pinned, baseRef: 'main', stale: false }), baseFeatures: async () => ({ lfs: false, submodules: false }), lfsAvailable: async () => true, prHead: async () => ({ moved: true }),
      },
    });
    const { projectId } = t;
    const r = await gate.pin({ projectId });
    if (r.blocked || !r.pin) throw new Error('không chốt được base');
    expect(r.pin.baseSha).toBe(pinned);
    const req = { projectId, entry: entry({ configAt: pinned }), writes: false, pin: r.pin };
    expect((await gate.check(req))?.error.trust?.workflow?.configSha).toBe(pinned);
    t.grant();
    expect(await gate.check(req)).toBeNull();
    expect(t.state.asked).toEqual([pinned, pinned]);
  });

  it('project bị gỡ hoặc tập tin cậy về rỗng trong lúc đọc git → theo trạng thái mới, không cho qua', async () => {
    const t = await setup();
    t.grant();
    t.state.during = () => void t.store.patch(t.projectId, () => ({ trustedWorkflowFiles: [] }));
    expect(part(await t.check())).toEqual([['fix.yaml', 'new'], ['a.md', 'new']]);
    t.grant();
    t.state.during = () => void env.db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(path.resolve('D:/repos/khac'), t.projectId);
    expect(await t.check()).toMatchObject({ code: 'not_found', reason: 'project_not_found' });
    env.db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(A, t.projectId);
    t.state.during = () => void t.store.patch(t.projectId, () => ({ removedAt: 1 }));
    expect(await t.check()).toMatchObject({ code: 'not_found', reason: 'project_not_found' });
  });
});

describe('service-project — ghi tập đã tin cậy (T-05-11, F12 R2d, F13 R1)', () => {
  it('INV-03: tập và event trust_granted ghi cùng transaction; event lỗi thì không ghi gì', async () => {
    const t = await setup();
    t.grant();
    expect(t.saved()).toEqual(FIX);
    expect(t.granted()).toMatchObject([{ actor: 'user', payload: { projectId: t.projectId, configSha: AT, workflow: { id: 'fix', file: '.aidev/workflows/fix.yaml', hash: h(1), prompts: 1 } } }]);
    expect((t.granted()[0]?.payload as { workflow: object }).workflow).not.toHaveProperty('commands');
    const failing = { db: env.db, events: { ...env.services.events, transact: ((fn: (emit: () => void) => unknown) => env.services.events.transact(() => fn(() => { throw new Error('không ghi được event'); }))) as never } };
    expect(() => grantWorkflowTrust(failing, { projectId: t.projectId, root: A, id: 'fix', configSha: AT, files: [file('workflow', 'b.yaml', 5)] })).toThrow('không ghi được event');
    expect(t.saved()).toEqual(FIX);
    // T-05-14: event đếm riêng file lệnh.
    t.grant([...FIX, { kind: 'command', path: '.claude/commands/a.md', sha256: h(3) }]);
    expect(t.granted()[1]).toMatchObject({ payload: { workflow: { prompts: 1, commands: 1 } } });
  });

  it('cộng dồn: bản cũ vẫn tin cậy; tin cậy lại không ghi trùng mà đưa lên mới nhất; tin cậy lệnh, đổi cấu hình không làm mất tập', async () => {
    const t = await setup();
    t.grant();
    t.grant([file('workflow', 'fix.yaml', 3), FIX[1] as WorkflowTrustFile]);
    expect(t.saved()).toEqual([FIX[0], file('workflow', 'fix.yaml', 3), FIX[1]]);
    const before = t.saved();
    await t.trustCommands();
    await env.call('project.trustInfo', { projectId: t.projectId });
    await env.call('project.update', { projectId: t.projectId, name: 'tên mới', settings: { namespace: 'dev' } });
    expect(t.saved()).toEqual(before);
    expect(await t.check()).toBeNull();
  });

  it('F12 R2d: giữ 500 mục mới nhất; mục cũ nhất bị bỏ thì phải tin cậy lại, mục vừa tin cậy không bao giờ bị bỏ', async () => {
    const t = await setup();
    t.grant();
    for (let i = 0; i < 498; i++) t.grant([file('workflow', `w${i}.yaml`, i + 10)]);
    expect(t.saved()).toHaveLength(500);
    expect(await t.check()).toBeNull();
    t.grant([file('workflow', 'moi.yaml', 7)]);
    expect(t.saved()).toHaveLength(500);
    expect(t.saved()?.at(-1)).toEqual(file('workflow', 'moi.yaml', 7));
    expect(part(await t.check())).toEqual([['fix.yaml', 'new']]);
    t.grant();
    expect(t.saved()).toHaveLength(500);
    expect(await t.check()).toBeNull();
  });

  it('project đã gỡ hoặc đã đổi thư mục, danh sách thiếu file workflow → lỗi, không ghi gì', async () => {
    const t = await setup();
    const error = (fn: () => void) => { try { fn(); return null; } catch (e) { return (e as ApiFailure).error; } };
    expect(error(() => t.grant(FIX, path.resolve('D:/repos/cu')))).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
    expect(error(() => t.grant(FIX.slice(1)))).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
    await env.call('project.remove', { projectId: t.projectId });
    expect(error(() => t.grant())).toMatchObject({ code: 'not_found', reason: 'project_not_found' });
    expect([t.saved(), t.granted()]).toEqual([[], []]);
  });

  it('đăng ký lại project đã gỡ → tập tin cậy về rỗng', async () => {
    const t = await setup();
    t.grant();
    await env.call('project.remove', { projectId: t.projectId });
    expect((await env.call('project.register', { path: A })).project.id).toBe(t.projectId);
    expect(t.saved()).toEqual([]);
  });

  it('dữ liệu lưu bị hỏng → coi như chưa tin cậy, không làm hỏng danh sách project', async () => {
    const t = await setup();
    for (const bad of [null, 'x', 5, { 0: FIX[0] }, [null, 'x', 1, [], {}, { ...FIX[0], kind: 'khac' }, { ...FIX[0], sha256: null }]]) {
      const meta = { ...(t.store.get(t.projectId)?.meta as object), trustedWorkflowFiles: bad };
      env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify(meta), t.projectId);
      expect((await env.call('projects.list', {})).items).toHaveLength(1);
      expect((await t.check())?.code, JSON.stringify(bad)).toBe('trust_required');
    }
    t.grant();
    expect(await t.check()).toBeNull();
    expect(workflowFileTrust({ trustedWorkflowFiles: [{ ...FIX[0], sha256: null } as never] }, { ...(FIX[0] as WorkflowTrustFile), sha256: null })).toBe('unreadable');
  });
});
