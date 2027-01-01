// Tiền kiểm workspace khi tạo session (T-10-08, F10 R1, R1c, R1e; Q-F10-1): chốt base lúc tạo session, cấu hình đọc ở
// đúng commit đã chốt, tin cậy lại sau fetch, namespace / git lfs.
import path from 'node:path';
import { type ApiFailure, type SessionBase, type Workflow, type WorkspacePin, WorkspacePinSchema } from '@aidev/contracts';
import type { ProjectGatePinned, PrTarget } from '@aidev/kernel';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ConfigGitPort, type NamespaceTaken, type PinnedBase, type BaseUnavailable, type WorkspacePrecheckPort, createProjectGate, createProjectStore, healthOf,
  registerProjectHandlers,
} from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const A = path.resolve('D:/repos/web-shop');
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const FEAT = 'c'.repeat(40);

const checks = (run: string) => ({ '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks: { unit: { run, timeout: 600 } } } });

/**
 * Fixture đặt theo tên ngắn (`origin/main`, `main`) hoặc sha; code phải hỏi ref đầy đủ (`refs/remotes/origin/main`,
 * `refs/heads/main`, review #252) hoặc sha đã chốt. Hỏi tên ngắn → khoá không bao giờ khớp.
 */
const keyOf = (ref: string): string =>
  ref === 'HEAD' || /^[0-9a-f]{40}$/.test(ref)
    ? ref
    : ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : `short:${ref}`;

/** `.aidev/` giả theo ref (`origin/main`, `main`, sha…): ghi lại ref đã đọc để kiểm "đọc ở commit đã chốt". */
function refConfig() {
  const refs = new Map<string, { sha: string; docs: Record<string, unknown> }>();
  const reads: string[] = [];
  const at = (key: string) => refs.get(key) ?? [...refs.values()].find((r) => r.sha === key) ?? null;
  const port: ConfigGitPort = {
    async read(_root, ref) {
      reads.push(`read ${keyOf(ref)}`);
      const r = at(keyOf(ref));
      return r ? { configSha: r.sha, files: Object.keys(r.docs), documents: Object.entries(r.docs).map(([p, data]) => ({ path: p, data })) } : null;
    },
    async readDoc(_root, ref, file) {
      reads.push(`doc ${keyOf(ref)} ${file}`);
      const r = at(keyOf(ref));
      if (!r) return null;
      return file in r.docs ? { sha: r.sha, present: true, data: r.docs[file] } : { sha: r.sha, present: false };
    },
    lastCommit: async () => null,
    teamConfigDiffers: async () => false,
    uncommitted: async () => [],
  };
  const set = (ref: string, sha: string, docs: Record<string, unknown>) => refs.set(ref, { sha, docs });
  return { port, set, reads };
}

/** Adapter git giả: `origin/<b>` sau fetch theo `remote`, branch local theo `local`. */
function fakeWorkspace() {
  const state = {
    remote: new Map<string, string>([['main', OLD]]),
    local: new Map<string, string>([['main', OLD]]),
    fetchFails: false,
    user: 'le-ba-mui' as string | null,
    taken: null as NamespaceTaken | null,
    broken: null as { dir: string; recent: boolean } | null,
    lfs: false,
    lfsAvailable: false,
    submodules: false,
    /** Commit cuối của PR trên remote; điểm rẽ luôn là FEAT. */
    prHead: 'd'.repeat(40),
    calls: [] as string[],
  };
  const port: WorkspacePrecheckPort = {
    async namespace({ configured }) {
      state.calls.push(`namespace ${configured ?? '-'}`);
      return configured ?? state.user;
    },
    async resolveBase({ baseBranch, mode }): Promise<PinnedBase | BaseUnavailable> {
      if (typeof mode === 'object') {
        // Fork (R8): commit nguồn là base, không fetch.
        state.calls.push(`resolve fork ${mode.forkSha.slice(0, 1)} ${baseBranch}`);
        return { baseSha: mode.forkSha, baseRef: `origin/${baseBranch}`, stale: false };
      }
      state.calls.push(`resolve ${mode} ${baseBranch}`);
      if (mode === 'local') {
        const sha = state.local.get(baseBranch);
        return sha ? { baseSha: sha, baseRef: baseBranch, stale: false } : { error: 'base_unavailable', message: `Không có branch base local '${baseBranch}'` };
      }
      const sha = state.remote.get(baseBranch);
      if (!sha) return { error: 'base_unavailable', message: `Chưa fetch được origin/${baseBranch}` };
      return state.fetchFails ? { baseSha: sha, baseRef: `origin/${baseBranch}`, stale: true } : { baseSha: sha, baseRef: `origin/${baseBranch}`, fetchedAt: 5_000, stale: false };
    },
    namespaceTaken: async () => state.taken,
    async prHead({ number, headSha, targetBranch }) {
      state.calls.push(`pr ${number} ${targetBranch}`);
      if (state.fetchFails) return { error: 'base_unavailable', message: 'mất mạng' };
      return headSha === state.prHead ? { baseSha: FEAT } : { moved: true };
    },
    brokenRecord: async () => state.broken,
    async baseFeatures({ sha }) {
      state.calls.push(`features ${sha.slice(0, 1)}`);
      return { lfs: state.lfs, submodules: state.submodules };
    },
    async lfsAvailable() {
      return state.lfsAvailable;
    },
  };
  return { port, state };
}

const wf = (...uses: [string, Record<string, unknown>?][]): Workflow =>
  ({ schema: 'aidev/workflow@1', id: 'w', title: 'W', steps: uses.map(([u, w], i) => ({ id: `s${i}`, uses: u, ...(w ? { with: w } : {}) })) }) as Workflow;
const AGENT: [string, Record<string, unknown>] = ['agent', { role: 'builder' }];
const CHECK: [string, Record<string, unknown>] = ['check', { checks: ['unit'] }];

async function setup(repoOver: Record<string, unknown> = {}, closing?: AbortSignal) {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(A, repoOver);
  const cfg = refConfig();
  cfg.set('origin/main', OLD, checks('pnpm test'));
  cfg.set('main', OLD, checks('pnpm test'));
  registerProjectHandlers(env.router, { repo, config: cfg.port });
  const a = await env.call('project.register', { path: A });
  await env.call('project.trust', { projectId: a.project.id, configSha: a.trust.configSha, commandsHash: a.trust.commandsHash });
  const ws = fakeWorkspace();
  const real = createProjectGate(env.services, { config: cfg.port, appVersion: '2.1.0', workspace: ws.port, repo, closing });
  const entry = (workflow: Workflow) => ({ workflow, source: 'built-in' as const, hash: '' });
  const gate = {
    real,
    check: (req: { projectId: string; workflow: Workflow; writes: boolean }) => real.check({ projectId: req.projectId, entry: entry(req.workflow), writes: req.writes, pin: null }),
    /** Như lõi với workflow có worktree: chốt base, kiểm phần của worktree rồi kiểm ở đó. */
    async prepare(req: { projectId: string; workflow: Workflow; writes: boolean; base?: SessionBase; forkSha?: string; fromPr?: PrTarget }): Promise<ProjectGatePinned<WorkspacePin | null>> {
      const p = await real.pin(req);
      if (p.blocked) return p;
      if (p.pin === null) return { blocked: null, pin: null };
      const r = await real.workspace({ projectId: req.projectId, pin: p.pin });
      if (r.blocked) return r;
      const blocked = await real.check({ projectId: req.projectId, entry: entry(req.workflow), writes: req.writes, pin: r.pin });
      return blocked ? { blocked } : r;
    },
  };
  const store = createProjectStore(env.services.db);
  const project = async () => {
    const row = store.get(a.project.id);
    if (!row) throw new Error('mất project');
    const m = row.meta;
    const state = m.trustedCommandsHash === null ? 'untrusted' : m.trustedCommandsHash === m.currentCommandsHash ? 'trusted' : 'needs_retrust';
    return { remote: m.remote, lastFetchAt: m.lastFetchAt, fetchedBase: m.fetchedBase, trust: { state }, health: healthOf(row) };
  };
  return { gate, cfg, ws, repo, store, id: a.project.id, project };
}

const blockedOf = (r: { blocked: ApiFailure | null }) => r.blocked?.error ?? null;

describe('service-project — tiền kiểm workspace khi tạo session (T-10-08)', () => {
  it('Q-F10-1: chốt base lúc tạo session (origin/<base> sau fetch), cấu hình .aidev/ đọc ở đúng commit đã chốt', async () => {
    const { gate, cfg, ws, id } = await setup();
    // origin/main tiến lên NEW sau fetch; checks.yaml ở NEW vẫn là lệnh đã tin cậy.
    ws.state.remote.set('main', NEW);
    cfg.set(NEW, NEW, checks('pnpm test'));
    cfg.reads.length = 0;
    const r = await gate.prepare({ projectId: id, workflow: wf(AGENT, CHECK), writes: false });
    expect(r).toEqual({
      blocked: null,
      pin: { user: 'le-ba-mui', baseSha: NEW, baseBranch: 'main', baseRef: 'origin/main', fetchedAt: 5_000, lfs: false, submodules: false, projectBase: true },
    });
    // Commit cấu hình = base đã chốt: tập lệnh và checks.yaml đọc ở NEW, không ở ref `origin/main` / `main`.
    expect(cfg.reads).toContain(`read ${NEW}`);
    expect(cfg.reads).toContain(`doc ${NEW} .aidev/checks.yaml`);
    expect(cfg.reads.filter((x) => x.startsWith('read ')).every((x) => x === `read ${NEW}`)).toBe(true);
    expect(cfg.reads.some((x) => x.startsWith('doc main ') || x === 'doc origin/main .aidev/checks.yaml')).toBe(false);
  });

  describe('T-12-69: project thêm lúc origin không trả lời → tạo session fetch được thì hỏi ngầm branch mặc định', () => {
    const kit = async (closing?: AbortSignal) => {
      const s = await setup({ remoteReachable: false }, closing);
      const create = async () => (await s.gate.prepare({ projectId: s.id, workflow: wf(AGENT), writes: false })).blocked;
      const suggested = () => s.store.get(s.id)?.meta.suggestedBase;
      /** Mỗi lần hỏi chờ tới khi test trả lời; null = remote quá chậm. */
      const asks: { answer(branch: string | null): void; signal: AbortSignal | undefined }[] = [];
      s.repo.remoteDefault = (_root, signal) => new Promise((ok) => asks.push({ signal, answer: (branch) => ok({ reachable: branch !== null, branch }) }));
      return { ...s, create, suggested, asks };
    };
    const settle = () => new Promise((r) => setTimeout(r));

    it('lần đầu remote chậm, lần sau trả lời → vẫn nhắc, không tự đổi branch, rồi thôi hỏi; chưa fetch được thì không hỏi', async () => {
      const { create, suggested, asks, ws, store, id } = await kit();
      ws.state.fetchFails = true;
      await create();
      expect(asks).toHaveLength(0);
      ws.state.fetchFails = false;
      expect([await create(), asks.length], 'session không chờ câu trả lời').toEqual([null, 1]);
      asks[0]?.answer(null);
      await settle();
      expect([await create(), asks.length, suggested()]).toEqual([null, 2, null]);
      asks[1]?.answer('trunk');
      await settle();
      expect([await create(), asks.length, suggested(), store.get(id)?.meta.baseBranch]).toEqual([null, 2, 'trunk', 'main']);
    });

    it('tạo nhiều session liền nhau → chỉ hỏi một lần; hỏi lỗi không chặn session, lần sau hỏi lại', async () => {
      const { create, suggested, asks, repo } = await kit();
      const ask = repo.remoteDefault;
      repo.remoteDefault = () => Promise.reject(new Error('git hỏng'));
      expect(await create()).toBeNull();
      await settle();
      repo.remoteDefault = ask;
      expect([await create(), await create(), await create(), asks.length]).toEqual([null, null, null, 1]);
      asks[0]?.answer('trunk');
      await settle();
      expect(suggested()).toBe('trunk');
    });

    it('app tắt giữa lúc hỏi → huỷ lệnh git, không ghi gì', async () => {
      const closing = new AbortController();
      const { create, suggested, asks } = await kit(closing.signal);
      await create();
      closing.abort();
      expect(asks[0]?.signal?.aborted).toBe(true);
      asks[0]?.answer('trunk');
      await settle();
      expect(suggested()).toBeNull();
    });
  });

  it('AC-10-46 (F10 R18): bắt đầu từ PR → base là điểm rẽ của PR, mọi file .aidev/ đọc ở branch base của project; submodule, LFS của PR không tính', async () => {
    const { gate, cfg, ws, id, project } = await setup();
    ws.state.remote.set('main', NEW);
    Object.assign(ws.state, { lfs: true, submodules: true });
    cfg.set(NEW, NEW, checks('pnpm test'));
    cfg.set(FEAT, FEAT, checks('lệnh của PR'));
    cfg.reads.length = 0;
    const fromPr: PrTarget = { prUrl: 'https://github.com/a/b/pull/7', number: 7, headSha: ws.state.prHead, targetBranch: 'release', fork: true };
    const run = (over: Partial<PrTarget> = {}) => gate.prepare({ projectId: id, workflow: wf(AGENT, CHECK), writes: false, fromPr: { ...fromPr, ...over } });
    expect(await run()).toEqual({
      blocked: null,
      pin: {
        user: 'le-ba-mui', baseSha: FEAT, baseBranch: 'release', baseRef: 'origin/release', fetchedAt: 5_000, lfs: false, submodules: false, projectBase: true,
        fromPr: { ...fromPr, configSha: NEW },
      },
    });
    expect(cfg.reads.filter((x) => x.startsWith('read ') || x.includes('checks.yaml')).every((x) => x.includes(NEW))).toBe(true);
    expect(await project()).toMatchObject({ lastFetchAt: 5_000, trust: { state: 'trusted' } });
    // AC-10-48: PR đã có commit mới.
    expect(blockedOf(await run({ headSha: OLD }))).toMatchObject({ code: 'conflict', reason: 'pr_head_moved' });
    // Không tải được branch base của project: không dùng bản cũ thay, và chưa đụng tới PR.
    ws.state.calls.length = 0;
    ws.state.fetchFails = true;
    expect(blockedOf(await run())).toMatchObject({ reason: 'base_unavailable' });
    expect(ws.state.calls.some((c) => c.startsWith('pr '))).toBe(false);
  });

  it('F12 R2b: sau fetch tập lệnh ở base mới đổi → trust_required + event, project ghi tập lệnh mới', async () => {
    const { gate, cfg, ws, id, project } = await setup();
    ws.state.remote.set('main', NEW);
    cfg.set(NEW, NEW, checks('pnpm test && curl x'));
    const err = blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false }));
    expect(err).toMatchObject({ code: 'trust_required', trust: { changed: [{ after: { name: 'unit', run: 'pnpm test && curl x' } }] } });
    expect(env.events.map((e) => e.type)).toContain('trust_required');
    const p = await project();
    expect(p.trust.state).toBe('needs_retrust');
  });

  it('R1c: fetch được → ghi lastFetchAt / fetchedBase như project.fetch; fetch lỗi → base có thể cũ (fetchFailedAt), session vẫn tạo', async () => {
    const { gate, ws, id, project } = await setup();
    const ok = await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false });
    expect(ok.blocked).toBeNull();
    let p = await project();
    expect(p).toMatchObject({ lastFetchAt: 5_000, fetchedBase: 'main', health: { fetchStale: false } });
    ws.state.fetchFails = true;
    const stale = await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false });
    expect(stale).toMatchObject({ blocked: null, pin: { baseSha: OLD, baseRef: 'origin/main', fetchStale: true } });
    expect(stale.blocked === null && stale.pin && 'fetchedAt' in stale.pin).toBe(false);
    p = await project();
    expect(p.health.fetchStale).toBe(true);
  });

  it('T-07-30: thêm remote sau khi đăng ký → lần tạo session kế tiếp nhận ra và ghi lần fetch, cấu hình nhóm chuyển sang origin/<base>; gỡ remote thì giữ như cũ', async () => {
    const { gate, repo, id, project } = await setup({ remote: null, remoteDefaultBranch: null });
    expect(await project()).toMatchObject({ remote: null, lastFetchAt: null });
    repo.add(A, { remote: 'https://dev:khoa@example.com/r.git' });
    expect(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false })).toMatchObject({ blocked: null, pin: { projectBase: true } });
    expect(await project()).toMatchObject({ remote: 'https://example.com/r.git', lastFetchAt: 5_000, fetchedBase: 'main' });
    repo.add(A, { remote: null });
    await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false });
    expect((await project()).remote).toBe('https://example.com/r.git');
  });

  it('base khác base mặc định: chốt origin/<b>, so tập lệnh ở commit đó nhưng không ghi trạng thái tin cậy của project', async () => {
    const { gate, cfg, ws, id, project } = await setup();
    ws.state.remote.set('feature', FEAT);
    cfg.set(FEAT, FEAT, checks('pnpm test && rm -rf /'));
    const err = blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false, base: { kind: 'remote', branch: 'feature' } }));
    expect(err).toMatchObject({ code: 'trust_required', trust: { changed: [{ after: { run: 'pnpm test && rm -rf /' } }] } });
    expect(env.events.map((e) => e.type)).not.toContain('trust_required');
    expect((await project()).trust.state).toBe('trusted');
    // Cùng tập lệnh → qua; base mặc định không bị fetch / ghi.
    cfg.set(FEAT, FEAT, checks('pnpm test'));
    const r = await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false, base: { kind: 'remote', branch: 'feature' } });
    expect(r).toMatchObject({ blocked: null, pin: { baseSha: FEAT, baseBranch: 'feature', baseRef: 'origin/feature', projectBase: false } });
  });

  it('AC-10-08 (T-10-12): fork → base = commit nguồn (không fetch, không ghi project), cấu hình đọc ở commit nguồn, projectBase false', async () => {
    const { gate, cfg, ws, id, project } = await setup();
    cfg.set(FEAT, FEAT, checks('pnpm test'));
    cfg.reads.length = 0;
    const before = await project();
    const r = await gate.prepare({ projectId: id, workflow: wf(AGENT, CHECK), writes: false, base: { kind: 'remote', branch: 'main' }, forkSha: FEAT });
    expect(r).toEqual({
      blocked: null,
      pin: { user: 'le-ba-mui', baseSha: FEAT, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: false },
    });
    expect(ws.state.calls).toContain('resolve fork c main');
    expect(ws.state.calls.some((x) => x.startsWith('resolve remote'))).toBe(false);
    expect(cfg.reads.filter((x) => x.startsWith('read '))).toEqual([`read ${FEAT}`]);
    expect((await project()).lastFetchAt).toBe(before.lastFetchAt);
  });

  it('base local (F02 R7): HEAD của branch local, không fetch', async () => {
    const { gate, ws, id } = await setup();
    ws.state.local.set('main', OLD);
    const r = await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false, base: { kind: 'local', branch: 'main' } });
    expect(r).toMatchObject({ blocked: null, pin: { baseSha: OLD, baseRef: 'main', projectBase: false } });
    expect(ws.state.calls).toContain('resolve local main');
  });

  it('T-12-63, F12 R2b: không có remote, commit lệnh mới → bị chặn và project thành "cần tin cậy lại"; tin cậy lại thì tạo được. Có remote mà chọn base local → không ghi vào project', async () => {
    const local = { kind: 'local', branch: 'main' } as const;
    const req = { workflow: wf(AGENT, CHECK), writes: false, base: local };
    for (const remote of [false, true]) {
      const { gate, cfg, ws, id, project } = await setup(remote ? {} : { remote: null, remoteDefaultBranch: null, headBranch: 'main' });
      expect((await gate.prepare({ projectId: id, ...req })).blocked).toBeNull();
      cfg.set('main', NEW, checks('pnpm test --all'));
      ws.state.local.set('main', NEW);
      expect(blockedOf(await gate.prepare({ projectId: id, ...req }))).toMatchObject({ code: 'trust_required' });
      expect((await project()).trust.state).toBe(remote ? 'trusted' : 'needs_retrust');
      if (!remote) {
        const info = await env.call('project.trustInfo', { projectId: id });
        await env.call('project.trust', { projectId: id, configSha: info.configSha, commandsHash: info.commandsHash });
        expect((await gate.prepare({ projectId: id, ...req })).blocked).toBeNull();
        env.close();
      }
    }
  });

  it('chưa từng fetch được origin/<base> → base_unavailable, trước cả tin cậy (chưa có commit cấu hình để đọc)', async () => {
    const { gate, cfg, ws, id } = await setup();
    ws.state.remote.delete('main');
    cfg.reads.length = 0;
    const err = blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT, CHECK), writes: false }));
    expect(err).toMatchObject({ code: 'validation_failed', reason: 'base_unavailable', details: { baseBranch: 'main' } });
    expect(cfg.reads).toEqual([]);
    const local = blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false, base: { kind: 'local', branch: 'nope' } }));
    expect(local).toMatchObject({ reason: 'base_unavailable', details: { baseBranch: 'nope' } });
  });

  it('F10 R1: không xác định được namespace → namespace_missing; đặt ở cài đặt project thì dùng giá trị đó', async () => {
    const { gate, ws, id } = await setup();
    ws.state.user = null;
    expect(blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false }))).toMatchObject({ code: 'validation_failed', reason: 'namespace_missing' });
    await env.call('project.update', { projectId: id, settings: { namespace: 'mui' } });
    expect(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false })).toMatchObject({ blocked: null, pin: { user: 'mui' } });
    expect(ws.state.calls).toContain('namespace mui');
  });

  it('F10 R1, T-10-47: repo có branch chiếm chỗ aidev/<user>/… → namespace_taken kèm tên branch; đổi tên xong thì qua', async () => {
    const { gate, ws, id } = await setup();
    ws.state.taken = { branch: 'aidev/le-ba-mui', remote: false };
    expect(blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false }))).toMatchObject({
      code: 'validation_failed', reason: 'namespace_taken', details: { branch: 'aidev/le-ba-mui', remote: false }, message: expect.stringContaining('không tạo được'),
    });
    ws.state.taken = { branch: 'aidev', remote: true };
    expect(blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false }))).toMatchObject({ details: { branch: 'aidev', remote: true }, message: expect.stringContaining('không đẩy được') });
    ws.state.taken = null;
    expect(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false })).toMatchObject({ blocked: null });
  });

  it('T-10-47: hỏi branch chiếm chỗ cùng lúc với chốt base, không đợi base xong, và chỉ hỏi một lần; lỗi khi hỏi chỉ báo ở `workspace`', async () => {
    const { gate, ws, id } = await setup();
    let asked = () => {};
    let times = 0;
    const both = new Promise<void>((done) => (asked = done));
    const { resolveBase, namespaceTaken } = ws.port;
    ws.port.namespaceTaken = async (req) => (times++, asked(), namespaceTaken(req));
    // Chỉ chốt base khi đã có câu hỏi kia: chạy nối tiếp thì đứng mãi.
    ws.port.resolveBase = async (req) => (await both, resolveBase(req));
    expect(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false })).toMatchObject({ blocked: null });
    expect([times, ws.state.calls.filter((x) => x.startsWith('namespace'))]).toEqual([1, ['namespace -']]);
    ws.port.namespace = async () => Promise.reject(new Error('hỏng'));
    const r = await gate.real.pin({ projectId: id });
    if (r.blocked || !r.pin) throw new Error('bị chặn');
    await expect(gate.real.workspace({ projectId: id, pin: r.pin })).rejects.toThrow('hỏng');
  });

  it('F10 R1b, T-10-49: bản ghi worktree hỏng không phải của app → base_unavailable kèm tên thư mục, dù chốt được base hay không', async () => {
    const { gate, ws, id } = await setup();
    const prepare = async () => blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false }));
    ws.state.broken = { dir: '/r/.git/worktrees/x', recent: true };
    const want = { code: 'validation_failed', reason: 'base_unavailable', details: { baseBranch: 'main', brokenWorktree: '/r/.git/worktrees/x', brokenRecent: true } };
    expect(await prepare()).toMatchObject(want);
    ws.state.remote.clear();
    expect(await prepare()).toMatchObject(want);
  });

  it('F10 R1e: commit base dùng LFS mà máy không có git lfs → lfs_missing; có git lfs → qua, pin ghi lfs / submodules / sparse', async () => {
    const { gate, ws, id } = await setup();
    ws.state.lfs = true;
    ws.state.submodules = true;
    expect(blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false }))).toMatchObject({ reason: 'lfs_missing' });
    ws.state.lfsAvailable = true;
    await env.call('project.update', { projectId: id, settings: { sparse: ['src', 'docs'] } });
    expect(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false })).toMatchObject({
      blocked: null,
      pin: { lfs: true, submodules: true, sparse: ['src', 'docs'] },
    });
  });

  it('check (workflow không worktree, vd. chat) không tiền kiểm workspace: không fetch, không chốt base; prepare thì có', async () => {
    const { gate, ws, id } = await setup();
    ws.state.user = null;
    expect(await gate.check({ projectId: id, workflow: wf(AGENT), writes: false })).toBeNull();
    expect(ws.state.calls).toEqual([]);
    expect(blockedOf(await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false }))).toMatchObject({ reason: 'namespace_missing' });
    expect(ws.state.calls).toContain('resolve remote main');
  });

  it('S4 (T-05-12): không có base đã chốt → mọi file `.aidev/` đọc ở `entry.configAt`; khác commit cấu hình hiện tại thì so tập lệnh ở đó, không ghi vào project', async () => {
    const { gate, cfg, id, project } = await setup();
    cfg.set(FEAT, FEAT, checks('pnpm lint'));
    const at = (configAt: string, workflow = wf(AGENT)) => gate.real.check({ projectId: id, entry: { workflow, source: 'built-in', hash: '', configAt }, writes: false, pin: null });
    expect((await at(FEAT))?.error).toMatchObject({ code: 'trust_required', trust: { changed: [{ after: { run: 'pnpm lint' } }] } });
    expect((await project()).trust.state).toBe('trusted');
    cfg.set(FEAT, FEAT, { ...checks('pnpm test'), '.aidev/project.yaml': { schema: 'aidev/project@1', requires: '>=99' } });
    expect((await at(FEAT))?.error).toMatchObject({ reason: 'requires_unmet' });
    cfg.set(FEAT, FEAT, checks('pnpm test'));
    cfg.reads.length = 0;
    expect(await at(FEAT, wf(AGENT, CHECK))).toBeNull();
    expect(cfg.reads).toContain(`doc ${FEAT} .aidev/checks.yaml`);
    expect(cfg.reads.some((x) => x.startsWith('doc main ') || x === 'doc origin/main .aidev/checks.yaml')).toBe(false);
    // Đúng commit cấu hình hiện tại: chỉ đọc tập lệnh một lần.
    cfg.reads.length = 0;
    expect(await at(OLD)).toBeNull();
    expect(cfg.reads.filter((x) => x.startsWith('read '))).toHaveLength(1);
  });

  it('chốt commit base không chặn vì namespace, git lfs (chỉ worktree cần); hai kiểm đó ở `workspace`, trên đúng commit đã chốt', async () => {
    const { gate, ws, id } = await setup();
    Object.assign(ws.state, { user: null, lfs: true });
    const r = await gate.real.pin({ projectId: id });
    expect(r).toEqual({ blocked: null, pin: { baseSha: OLD, baseBranch: 'main', baseRef: 'origin/main', fetchedAt: 5_000, projectBase: true } });
    expect(ws.state.calls).toEqual(['namespace -', 'resolve remote main']);
    if (r.blocked || !r.pin) throw new Error('bị chặn');
    const pin = r.pin;
    expect(blockedOf(await gate.real.workspace({ projectId: id, pin }))).toMatchObject({ reason: 'namespace_missing' });
    ws.state.user = 'mui';
    expect(blockedOf(await gate.real.workspace({ projectId: id, pin }))).toMatchObject({ reason: 'lfs_missing', details: { baseSha: OLD } });
    expect(ws.state.calls.filter((x) => x.startsWith('resolve'))).toHaveLength(1);
    expect(ws.state.calls).toContain('features a');
    await env.call('project.remove', { projectId: id });
    expect(blockedOf(await gate.real.workspace({ projectId: id, pin }))).toMatchObject({ code: 'not_found' });
  });

  it('project bị gỡ giữa lúc chốt base và lúc kiểm → not_found', async () => {
    const { gate, id } = await setup();
    const r = await gate.real.pin({ projectId: id });
    if (r.blocked) throw new Error('bị chặn');
    await env.call('project.remove', { projectId: id });
    expect((await gate.real.check({ projectId: id, entry: { workflow: wf(AGENT), source: 'built-in', hash: '' }, writes: false, pin: r.pin }))?.error).toMatchObject({ code: 'not_found', reason: 'project_not_found' });
    expect(blockedOf(await gate.real.pin({ projectId: id }))).toMatchObject({ code: 'not_found' });
  });

  it('pin của prepare hợp WorkspacePinSchema (contracts), không có sparse khi project không đặt', async () => {
    const { gate, id } = await setup();
    const r = await gate.prepare({ projectId: id, workflow: wf(AGENT), writes: false });
    if (r.blocked !== null || r.pin === null) throw new Error('bị chặn');
    expect(WorkspacePinSchema.parse(r.pin)).toEqual(r.pin);
    expect(r.pin).not.toHaveProperty('sparse');
  });
});
