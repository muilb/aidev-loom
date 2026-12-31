// T-05-11 trên engine thật + git thật (F12 R2d, INV-21, INV-10; F05 AC-05-17 phần engine): `workflow.trustInfo`,
// `workflow.trust` và cổng tạo session với workflow của project. Cổng gọi trực tiếp; đường qua `session.create` ở `project-sessions.test.ts`.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiError, AuditKeyring, Workflow, WorkflowTrustFile, WorkflowTrustInfo } from '@aidev/contracts';
import { WORKFLOW_TRUST_LIMITS, WorkspacePinSchema, workflowTrustFiles } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { createProjectGate } from '@aidev/service-project';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRouter, defaultEngineGit, echoScript, type Engine, projectPromptPort, projectWorkflowSource, promptRepoPath, startEngine, checkedWorkflowFiles } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const DIR = '.aidev/workflows/';
const LF = '\n';
const sha256 = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

/** Mỗi phần tử của `prompts` là một bước đọc file đó. */
const flow = (id: string, prompts: string[] = [], tail = '', title = id) => [
  'schema: aidev/workflow@1', `id: ${id}`, `title: ${title}`, 'workspace: none', 'steps:', '  - { id: s, uses: agent, with: { role: reviewer, profile: read-only, prompt: xem } }',
  ...prompts.map((p, i) => `  - { id: p${i}, uses: agent, with: { role: reviewer, profile: read-only, prompt_file: ${JSON.stringify(p)} } }`), tail,
].join(LF);
const FIX = { [`${DIR}fix.yaml`]: flow('fix', ['prompts/a.md']), [`${DIR}prompts/a.md`]: 'làm việc A' };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, args: string[], input?: string | Buffer) =>
  execFileSync('git', ['-c', 'user.name=An', '-c', 'user.email=an@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', ...(input === undefined ? {} : { input }), stdio: ['pipe', 'pipe', 'pipe'] }).trim();

function put(root: string, files: Record<string, string | Buffer>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

function commit(root: string, files: Record<string, string | Buffer>, message = 'c'): string {
  put(root, files);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
}

/** Thêm mục tuỳ ý vào index (symlink, submodule, tên file Windows không tạo được) rồi commit. */
function commitEntry(root: string, mode: string, oid: string, file: string): string {
  git(root, ['update-index', '--add', '--cacheinfo', `${mode},${oid},${file}`]);
  git(root, ['commit', '-q', '-m', 'mục']);
  return git(root, ['rev-parse', 'HEAD']);
}
const blob = (root: string, body: string) => git(root, ['hash-object', '-w', '--stdin'], body);

/** `upstream` là remote; `work` là clone đã đăng ký làm project. */
async function boot(files: Record<string, string | Buffer> = FIX) {
  const upstream = tempHome('aidev trust upstream ');
  git(upstream, ['init', '-q', '-b', 'main']);
  commit(upstream, { 'a.txt': '1', ...files });
  const work = path.join(tempHome('aidev trust clone '), 'dự án');
  git(path.dirname(work), ['clone', '-q', upstream, work]);
  git(work, ['config', 'user.name', 'Dev']);
  git(work, ['config', 'user.email', 'dev@example.invalid']);
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e));
  const g = defaultEngineGit(tempHome(), onError);
  if (!g) throw new Error('không có git');
  const workflowsDir = tempHome('aidev trust wf ');
  put(workflowsDir, {
    'demo.yaml': flow('demo'),
    'ghi.yaml': 'schema: aidev/workflow@1\nid: ghi\ntitle: Ghi\nworkspace: worktree\nsteps:\n  - { id: s, uses: agent, with: { role: reviewer, profile: read-only, prompt: xem } }\n',
  });
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, workflowsDir, onError });
  engines.push(engine);
  const { services } = engine;
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: never; error?: ApiError }>;
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as T;
  };
  await ok('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
  const projectId = (await ok<{ project: { id: string } }>('command', 'project.register', { path: work })).project.id;
  const info = (id = 'fix', at: object = {}) => ok<WorkflowTrustInfo & { configSha: string }>('query', 'workflow.trustInfo', { projectId, id, ...at });
  const infoError = async (id = 'fix', at: object = {}) => (await send('query', 'workflow.trustInfo', { projectId, id, ...at })).error;
  const trust = (i: Pick<WorkflowTrustInfo, 'configSha'>, files: readonly WorkflowTrustFile[] | null, at: object = {}, id = 'fix') =>
    send('command', 'workflow.trust', { projectId, id, configSha: i.configSha, files, ...at });
  const saved = () => (JSON.parse(services.db.prepare('SELECT settings_json AS j FROM projects WHERE id = ?').get<{ j: string }>(projectId)?.j ?? '{}') as { trustedWorkflowFiles?: WorkflowTrustFile[] }).trustedWorkflowFiles ?? [];
  const granted = () => services.db.prepare("SELECT actor, payload_json AS p FROM events WHERE type = 'trust_granted' ORDER BY id").all<{ actor: string; p: string }>().map((e) => ({ actor: e.actor, ...(JSON.parse(e.p) as object) }));
  const source = projectWorkflowSource({ git: g, db: services.db });
  const gate = createProjectGate(services, { workflows: checkedWorkflowFiles({ git: g, db: services.db, onError }) });
  /** Cổng với đúng workflow đọc ở commit `sha`, như lõi gọi (T-05-12). */
  const gateAt = async (sha: string, id = 'fix', over: Partial<Workflow> = {}) => {
    const file = (await source.read(projectId, sha))?.files.find((f) => (f.data as { id: string }).id === id);
    const r = await gate.check({ projectId, entry: { workflow: { ...(file?.data as Workflow), ...over }, source: 'project', hash: '', configAt: sha }, writes: false, pin: null });
    return r?.error ?? null;
  };
  const fetch = () => ok('command', 'project.fetch', { projectId });
  return { upstream, work, g, engine, errors, projectId, send, ok, info, infoError, trust, saved, granted, gateAt, gate, fetch };
}

const CHANGED = { ok: false, error: { code: 'conflict', reason: 'workflow_changed' } };
const reasons = (e: ApiError | null) => e?.trust?.workflow?.files.map((f) => [f.kind, f.path, f.reason]);

describe('T-05-11 workflow.trustInfo → workflow.trust → cổng tạo session', () => {
  it('AC-05-17 (một phần: engine, cổng gọi trực tiếp), INV-21: chưa tin cậy → trust_required; dev xem đúng nội dung rồi tin cậy → qua cổng; event trust_granted cùng nội dung', async () => {
    const e = await boot();
    const sha = git(e.upstream, ['rev-parse', 'HEAD']);
    const i = await e.info();
    expect(i).toMatchObject({
      state: 'untrusted', configSha: sha, workflow: { id: 'fix' }, notices: [],
      file: { path: `${DIR}fix.yaml`, trust: 'new', lastCommit: { sha, author: 'An <an@example.invalid>' } },
      prompts: [{ promptFile: 'prompts/a.md', status: 'complete', path: `${DIR}prompts/a.md`, sha256: sha256('làm việc A'), text: 'làm việc A', trust: 'new', lastCommit: { sha } }],
    });
    const blocked = await e.gateAt(sha);
    expect(blocked).toMatchObject({ code: 'trust_required', trust: { projectId: e.projectId, added: [], changed: [], removed: [], workflow: { id: 'fix', configSha: sha } } });
    expect(reasons(blocked)).toEqual([['workflow', `${DIR}fix.yaml`, 'new'], ['prompt', `${DIR}prompts/a.md`, 'new']]);

    const files = workflowTrustFiles(i);
    expect(await e.trust(i, files)).toMatchObject({ ok: true, output: { ok: true } });
    expect(await e.gateAt(sha)).toBeNull();
    expect((await e.info()).state).toBe('trusted');
    expect(e.saved()).toEqual(files);
    expect(e.granted()).toEqual([{
      actor: 'user', projectId: e.projectId, configSha: sha,
      workflow: { id: 'fix', file: `${DIR}fix.yaml`, hash: i.file.sha256, prompts: 1, filesHash: expect.stringMatching(/^[0-9a-f]{64}$/) },
    }]);
    expect(e.errors).toEqual([]);
  }, 60_000);

  it('AC-05-17 (một phần: engine, cổng gọi trực tiếp), INV-21: đồng đội đổi prompt → chỉ workflow đó bị chặn lại, kèm file đã đổi; bản cũ vẫn dùng được', async () => {
    const e = await boot({ ...FIX, [`${DIR}khac.yaml`]: flow('khac') });
    const old = await e.info();
    await e.trust(old, workflowTrustFiles(old));
    const other = await e.info('khac');
    await e.trust(other, workflowTrustFiles(other), {}, 'khac');
    const next = commit(e.upstream, { [`${DIR}prompts/a.md`]: 'làm việc B' }, 'đổi prompt');
    await e.fetch();
    expect(reasons(await e.gateAt(next))).toEqual([['prompt', `${DIR}prompts/a.md`, 'changed']]);
    expect(await e.gateAt(next, 'khac')).toBeNull();
    expect(await e.gateAt(old.configSha)).toBeNull();
    const now = await e.info();
    expect(now).toMatchObject({ state: 'untrusted', file: { trust: 'trusted', lastCommit: { sha: old.configSha } }, prompts: [{ trust: 'changed', text: 'làm việc B', lastCommit: { sha: next } }] });
    expect(await e.trust(now, workflowTrustFiles(now))).toMatchObject({ ok: true });
    expect([await e.gateAt(next), await e.gateAt(old.configSha)]).toEqual([null, null]);
  }, 60_000);

  it('F12 R2d: nội dung hay commit đổi giữa trustInfo và trust, thiếu / thừa file, sai mã → conflict, không ghi gì', async () => {
    const e = await boot({ ...FIX, [`${DIR}prompts/b.md`]: 'b' });
    const i = await e.info();
    const files = workflowTrustFiles(i) ?? [];
    const [wf, a] = files as [WorkflowTrustFile, WorkflowTrustFile];
    const b: WorkflowTrustFile = { kind: 'prompt', path: `${DIR}prompts/b.md`, sha256: sha256('b') };
    const zero = '0'.repeat(64);
    for (const bad of [[wf], [wf, a, b], [wf, b], [wf, { ...a, sha256: zero }], [{ ...wf, sha256: zero }, a], [{ ...wf, path: `${DIR}x.yaml` }, a]]) {
      expect(await e.trust(i, bad), JSON.stringify(bad)).toMatchObject(CHANGED);
    }
    expect(await e.trust({ configSha: 'f'.repeat(40) }, files)).toMatchObject(CHANGED);
    // Đồng đội đẩy commit mới và engine fetch: kể cả khi file không đổi, dev phải xem lại ở commit mới.
    commit(e.upstream, { 'a.txt': '2' });
    await e.fetch();
    expect(await e.trust(i, files)).toMatchObject(CHANGED);
    // Workflow bị xoá, hoặc hỏng.
    const again = await e.info();
    fs.rmSync(path.join(e.upstream, `${DIR}fix.yaml`));
    commit(e.upstream, {});
    await e.fetch();
    expect(await e.trust(again, files)).toMatchObject(CHANGED);
    expect(await e.infoError()).toMatchObject({ code: 'not_found', reason: 'workflow_not_found' });
    commit(e.upstream, { [`${DIR}fix.yaml`]: flow('fix', [], 'policy: them') });
    await e.fetch();
    expect(await e.trust(again, files)).toMatchObject(CHANGED);
    expect(await e.infoError()).toMatchObject({ code: 'validation_failed', reason: 'workflow_invalid' });
    expect([e.saved(), e.granted()]).toEqual([[], []]);
  }, 60_000);

  it('02 §3.9, INV-21: base local và base khác đọc ở đúng commit của branch đó; không đọc working tree, không fetch', async () => {
    const e = await boot();
    const main = await e.info();
    git(e.work, ['checkout', '-q', '-b', 'wip']);
    const wip = commit(e.work, { [`${DIR}prompts/a.md`]: 'bản wip' });
    put(e.work, { [`${DIR}prompts/a.md`]: 'chưa commit', [`${DIR}fix.yaml`]: flow('fix') });
    const at = { base: { kind: 'local', branch: 'wip' } };
    const local = await e.info('fix', at);
    expect(local).toMatchObject({ configSha: wip, prompts: [{ text: 'bản wip' }] });
    expect(await e.info()).toEqual(main);
    // Tin cậy ở base local không làm bản ở base mặc định thành tin cậy, và gửi nhầm base thì không khớp commit.
    expect(await e.trust(local, workflowTrustFiles(local))).toMatchObject(CHANGED);
    expect(await e.trust(local, workflowTrustFiles(local), at)).toMatchObject({ ok: true });
    expect(await e.gateAt(wip)).toBeNull();
    expect(reasons(await e.gateAt(main.configSha))).toEqual([['prompt', `${DIR}prompts/a.md`, 'changed']]);
    // Branch đã xem bị xoá trước khi bấm: báo đã đổi để UI tải lại.
    git(e.work, ['checkout', '-q', '-f', 'main']);
    git(e.work, ['branch', '-q', '-D', 'wip']);
    expect(await e.trust(local, workflowTrustFiles(local), at)).toMatchObject(CHANGED);
    // Branch chỉ có ở remote: chưa fetch thì chưa đọc được, và trustInfo không tự fetch.
    git(e.upstream, ['checkout', '-q', '-b', 'khac']);
    commit(e.upstream, { 'a.txt': '3' });
    expect(await e.infoError('fix', { base: { kind: 'remote', branch: 'khac' } })).toMatchObject({ code: 'not_found', reason: 'config_commit_not_found' });
    expect(await e.infoError('fix', { base: { kind: 'local', branch: 'khong-co' } })).toMatchObject({ code: 'not_found', reason: 'branch_not_found' });
    expect(await e.infoError('fix', { base: { kind: 'local', branch: 'wip~1' } })).toMatchObject({ code: 'invalid_input' });
  }, 60_000);

  it('F10 R8, INV-21: forkFrom đọc ở commit nguồn; session nguồn chưa kết thúc, không có worktree, thuộc project khác → từ chối', async () => {
    const e = await boot();
    const first = await e.info();
    const create = async (workflowId: string) =>
      (await e.ok<{ session: { id: string } }>('command', 'session.create', { workflowId, projectId: e.projectId, request: 'x' })).session.id;
    const { db } = e.engine.services;
    // Fork chỉ cần session nguồn đã kết thúc, không cần chạy xong.
    const src = await create('ghi');
    await vi.waitFor(() => expect(db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(src)?.state).toMatch(/^(succeeded|failed)$/), { timeout: 20_000, interval: 50 });
    const pin = WorkspacePinSchema.parse(JSON.parse(db.prepare('SELECT workspace_pin_json AS p FROM sessions WHERE id = ?').get<{ p: string }>(src)?.p ?? ''));
    expect(pin.baseSha).toBe(first.configSha);
    commit(e.upstream, { [`${DIR}prompts/a.md`]: 'mới' });
    await e.fetch();
    const at = { forkFrom: src };
    const fork = await e.info('fix', at);
    expect(fork).toMatchObject({ configSha: first.configSha, prompts: [{ text: 'làm việc A' }] });
    expect(await e.trust(fork, workflowTrustFiles(fork))).toMatchObject(CHANGED);
    expect(await e.trust(fork, workflowTrustFiles(fork), at)).toMatchObject({ ok: true });
    expect(await e.gateAt(fork.configSha)).toBeNull();

    const flat = await create('demo');
    await vi.waitFor(() => expect(db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(flat)?.state).toBe('succeeded'), { timeout: 20_000, interval: 50 });
    expect(await e.infoError('fix', { forkFrom: flat })).toMatchObject({ code: 'validation_failed', reason: 'fork_needs_worktree' });
    db.prepare("UPDATE sessions SET state = 'running' WHERE id = ?").run(src);
    expect(await e.infoError('fix', at)).toMatchObject({ code: 'conflict', reason: 'state' });
    const other = path.join(tempHome('aidev trust khac '), 'repo');
    git(path.dirname(other), ['clone', '-q', e.upstream, other]);
    const p2 = (await e.ok<{ project: { id: string } }>('command', 'project.register', { path: other })).project.id;
    expect(await e.infoError('fix', { ...at, projectId: p2 })).toMatchObject({ code: 'invalid_input', fieldErrors: { forkFrom: 'other_project' } });
  }, 90_000);
});

describe('T-05-11 đọc prompt_file từ object git (F12 R2d, plan §11.4 S4)', () => {
  const LIMIT = WORKFLOW_TRUST_LIMITS.promptBytes;

  it('INV-21: thiếu, symlink, thư mục, submodule, quá 64 KB, không phải UTF-8, đường dẫn khai sai → nói rõ lý do, không có mã nội dung, cổng chặn', async () => {
    const names = ['thieu.md', 'link.md', 'prompts', 'sub', 'lon.md', 'nhi-phan.md', '../../a.txt', 'thu-muc-link/a.md', 'rat-lon.md', 'vua-tran.md'];
    const e = await boot({
      [`${DIR}fix.yaml`]: flow('fix', names), [`${DIR}prompts/a.md`]: 'a', [`${DIR}lon.md`]: 'ă'.repeat(LIMIT / 2 + 1), [`${DIR}rat-lon.md`]: 'x'.repeat(4 * LIMIT + 1),
      [`${DIR}nhi-phan.md`]: Buffer.from([0x61, 0xff, 0x62]), [`${DIR}vua-tran.md`]: 'x'.repeat(LIMIT),
    });
    commitEntry(e.upstream, '120000', blob(e.upstream, '../../a.txt'), `${DIR}link.md`);
    commitEntry(e.upstream, '120000', blob(e.upstream, 'prompts'), `${DIR}thu-muc-link`);
    const sha = commitEntry(e.upstream, '160000', git(e.upstream, ['rev-parse', 'HEAD']), `${DIR}sub`);
    await e.fetch();
    const i = await e.info();
    const status = i.prompts.map((p) => [p.promptFile, p.status === 'unreadable' ? p.problem : p.status]);
    expect(status).toEqual([
      ['thieu.md', 'missing'], ['link.md', 'not_regular_file'], ['prompts', 'not_regular_file'], ['sub', 'not_regular_file'], ['lon.md', 'truncated'],
      ['nhi-phan.md', 'not_utf8'], ['../../a.txt', 'invalid_path'], ['thu-muc-link/a.md', 'missing'], ['rat-lon.md', 'truncated'], ['vua-tran.md', 'complete'],
    ]);
    expect(i.prompts[4]).toEqual({ promptFile: 'lon.md', status: 'truncated', bytes: LIMIT + 2, text: 'ă'.repeat(WORKFLOW_TRUST_LIMITS.promptHead) });
    expect(i.state).toBe('untrusted');
    expect(workflowTrustFiles(i)).toBeNull();
    // Tự dựng danh sách bằng mã của file thật cũng không qua: engine không tin cậy file nó không đọc được đủ.
    const files: WorkflowTrustFile[] = [{ kind: 'workflow', path: i.file.path, sha256: i.file.sha256 }, ...names.filter((n) => !n.startsWith('.')).map((n) => ({ kind: 'prompt' as const, path: `${DIR}${n}`, sha256: sha256('ă'.repeat(LIMIT / 2 + 1)) }))];
    expect(await e.trust(i, files)).toMatchObject(CHANGED);
    const blocked = await e.gateAt(sha);
    expect(blocked?.message).toContain('không đọc được đủ');
    expect(reasons(blocked)?.map((r) => r[2])).toEqual(['new', ...names.map((n) => (n === 'vua-tran.md' ? 'new' : 'unreadable'))]);
  }, 60_000);

  it('F12 R2d: cả workflow quá 256 KB → total_too_large; đúng 256 KB → đọc đủ', async () => {
    const five = ['1.md', '2.md', '3.md', '4.md', '5.md'];
    const e = await boot({
      [`${DIR}fix.yaml`]: flow('fix', five), [`${DIR}vua.yaml`]: flow('vua', five.slice(0, 4)), ...Object.fromEntries(five.map((f) => [`${DIR}${f}`, f[0]?.repeat(f === '5.md' ? 1 : LIMIT) ?? ''])),
    });
    expect((await e.info()).prompts.map((p) => (p.status === 'unreadable' ? p.problem : p.status))).toEqual(['complete', 'complete', 'complete', 'complete', 'total_too_large']);
    expect((await e.info('vua')).prompts.every((p) => p.status === 'complete')).toBe(true);
  }, 60_000);

  it('đường dẫn khớp nguyên văn: tên có ký tự mẫu không lấy file khác, tác giả là của đúng file; hai cách viết tính một file', async () => {
    const e = await boot({ [`${DIR}fix.yaml`]: flow('fix', ['[ab].md', 'p/x.md', 'p\\x.md']), [`${DIR}a.md`]: 'a', [`${DIR}p/x.md`]: 'x' });
    const first = commitEntry(e.upstream, '100644', blob(e.upstream, 'mẫu'), `${DIR}[ab].md`);
    git(e.upstream, ['checkout', '-q', '--', '.']);
    commit(e.upstream, { [`${DIR}a.md`]: 'a2' });
    await e.fetch();
    const i = await e.info();
    expect(i.prompts).toMatchObject([{ text: 'mẫu', path: `${DIR}[ab].md`, lastCommit: { sha: first } }, { path: `${DIR}p/x.md` }, { promptFile: 'p\\x.md', path: `${DIR}p/x.md` }]);
    const files = workflowTrustFiles(i);
    expect(files).toHaveLength(3);
    expect(await e.trust(i, files)).toMatchObject({ ok: true });
    expect(await e.gateAt(i.configSha)).toBeNull();
  }, 60_000);

  it('INV-21: object của prompt mất khỏi repo → read_failed, không phải missing; git lỗi → cổng vẫn chặn', async () => {
    const e = await boot();
    const ok = await e.info();
    await e.trust(ok, workflowTrustFiles(ok));
    commit(e.upstream, { [`${DIR}prompts/a.md`]: 'sẽ mất' });
    await e.fetch();
    const sha = git(e.work, ['rev-parse', 'origin/main']);
    const oid = git(e.work, ['rev-parse', `${sha}:${DIR}prompts/a.md`]);
    // Bỏ đúng một object: giải nén pack (nếu fetch giữ pack) rồi xoá file object.
    const objects = path.join(e.work, '.git/objects');
    for (const f of fs.readdirSync(path.join(objects, 'pack')).filter((f) => f.endsWith('.pack'))) {
      const moved = path.join(e.work, '..', f);
      fs.renameSync(path.join(objects, 'pack', f), moved);
      fs.chmodSync(moved, 0o600);
      execFileSync('git', ['unpack-objects', '-q'], { cwd: e.work, input: fs.readFileSync(moved) });
    }
    const loose = path.join(objects, oid.slice(0, 2), oid.slice(2));
    fs.chmodSync(loose, 0o600);
    fs.rmSync(loose);
    const i = await e.info();
    expect(i.prompts).toEqual([{ promptFile: 'prompts/a.md', status: 'unreadable', problem: 'read_failed' }]);
    expect(reasons(await e.gateAt(sha))).toEqual([['prompt', `${DIR}prompts/a.md`, 'unreadable']]);
    // Commit không có trong repo: không đọc được cả workflow.
    const none = await e.gate.check({ projectId: e.projectId, entry: { workflow: ok.workflow, source: 'project', hash: '', configAt: 'e'.repeat(40) }, writes: false, pin: null });
    expect(reasons(none?.error ?? null)).toEqual([['workflow', '.aidev/workflows', 'unreadable']]);
  }, 60_000);

  it('INV-21: git lỗi khi đọc prompt → mọi prompt read_failed và báo lỗi, không coi như không có file', async () => {
    const e = await boot();
    const seen: unknown[] = [];
    const broken = { ...e.g, git: { ...e.g.git, run: () => Promise.reject(new Error('git lỗi')) } };
    const port = projectPromptPort({ git: broken, db: e.engine.services.db, onError: (x) => void seen.push(x) });
    expect([...(await port.read(e.projectId, 'a'.repeat(40), ['prompts/a.md', '../x']))]).toEqual([
      ['prompts/a.md', { path: `${DIR}prompts/a.md`, problem: 'read_failed' }], ['../x', { path: null, problem: 'invalid_path' }],
    ]);
    expect(seen).toHaveLength(1);
  }, 60_000);

  it('promptRepoPath: cùng luật với prompt built-in và lõi', () => {
    expect(promptRepoPath('prompts\\sửa code.md')).toBe(`${DIR}prompts/sửa code.md`);
    for (const bad of ['', '/a.md', '\\a.md', 'C:\\a.md', 'c:a.md', '~/a.md', '~a.md', '\\\\?\\C:\\a.md', 'a//b.md', './a.md', 'a/../b.md', '..', 'a:b.md', 'nul', 'prompts/CON.md', 'com1.txt', 'a\u0000.md', 'a\u202eb.md', 'a\nb.md']) {
      expect(promptRepoPath(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('T-05-11 cổng, thao tác đồng thời, INV-10', () => {
  it('INV-21: mã nội dung tính trên đúng workflow sắp chạy, không theo file ở commit', async () => {
    const e = await boot();
    const i = await e.info();
    await e.trust(i, workflowTrustFiles(i));
    expect(await e.gateAt(i.configSha)).toBeNull();
    expect(reasons(await e.gateAt(i.configSha, 'fix', { title: 'Khác' }))).toEqual([['workflow', `${DIR}fix.yaml`, 'changed']]);
  }, 60_000);

  it('hai lệnh trust chạy cùng lúc (hai workflow, rồi cùng một workflow) → không mất mục nào, không ghi trùng', async () => {
    const e = await boot({ ...FIX, [`${DIR}hai.yaml`]: flow('hai', ['prompts/a.md']) });
    const [a, b] = [await e.info(), await e.info('hai')];
    const both = await Promise.all([e.trust(a, workflowTrustFiles(a)), e.trust(b, workflowTrustFiles(b), {}, 'hai'), e.trust(a, workflowTrustFiles(a))]);
    expect(both.map((r) => r.ok)).toEqual([true, true, true]);
    expect(e.saved().map((f) => f.path).sort()).toEqual([`${DIR}fix.yaml`, `${DIR}hai.yaml`, `${DIR}prompts/a.md`]);
    expect([await e.gateAt(a.configSha), await e.gateAt(a.configSha, 'hai')]).toEqual([null, null]);
    expect(e.granted()).toHaveLength(3);
  }, 60_000);

  it('project bị gỡ trước hoặc giữa lúc tin cậy → not_found, không ghi; đăng ký lại thì phải tin cậy lại', async () => {
    const e = await boot();
    const i = await e.info();
    const files = workflowTrustFiles(i);
    const [during] = await Promise.all([e.trust(i, files), e.ok('command', 'project.remove', { projectId: e.projectId })]);
    expect(during).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'project_not_found' } });
    expect(await e.trust(i, files)).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'project_not_found' } });
    expect(await e.infoError()).toMatchObject({ code: 'not_found', reason: 'project_not_found' });
    expect([e.saved(), e.granted()]).toEqual([[], []]);
    await e.ok('command', 'project.register', { path: e.work });
    expect(await e.trust(i, files)).toMatchObject({ ok: true });
    await e.ok('command', 'project.remove', { projectId: e.projectId });
    await e.ok('command', 'project.register', { path: e.work });
    expect((await e.info()).state).toBe('untrusted');
  }, 60_000);

  it('INV-10: agent phát envelope workflow.trust đúng nội dung → tập tin cậy không đổi, không có trust_granted; lệnh của UI thì có hiệu lực', async () => {
    const e = await boot();
    const i = await e.info();
    const rpc = JSON.stringify({ apiVersion: 1, id: 'agent-1', kind: 'command', name: 'workflow.trust', input: { projectId: e.projectId, id: 'fix', configSha: i.configSha, files: workflowTrustFiles(i) } });
    // `echoScript` trả nguyên văn yêu cầu: output của lượt agent chính là envelope.
    const { session } = await e.ok<{ session: { id: string } }>('command', 'session.create', { workflowId: 'demo', projectId: e.projectId, request: rpc });
    const { db } = e.engine.services;
    await vi.waitFor(() => expect(db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(session.id)?.state).toBe('succeeded'), { timeout: 20_000, interval: 50 });
    expect([e.saved(), e.granted()]).toEqual([[], []]);
    expect(await e.send('query', 'workflow.trust', (JSON.parse(rpc) as { input: unknown }).input)).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'kind' } });
    expect(await e.trust(i, workflowTrustFiles(i))).toMatchObject({ ok: true });
    expect(e.granted()).toMatchObject([{ actor: 'user' }]);
  }, 60_000);

  it('chưa nối git → unsupported; workflow built-in không cần tin cậy, không có trustInfo', async () => {
    const e = await boot();
    expect(await e.infoError('demo')).toMatchObject({ code: 'not_found', reason: 'workflow_not_found' });
    const bare = createRouter(e.engine.services);
    expect(await bare.dispatch({ apiVersion: 1, id: 'x', kind: 'query', name: 'workflow.trustInfo', input: { projectId: e.projectId, id: 'fix' } })).toMatchObject({ ok: false, error: { code: 'unsupported' } });
  }, 60_000);

  it('F12 R2d, plan §11.4 S7: git.pr không chắc có approval đứng trước → lưu ý pr_without_approval ở màn tin cậy, vẫn tin cậy được', async () => {
    const e = await boot({ [`${DIR}fix.yaml`]: flow('fix', [], '  - { id: test, uses: check, with: { checks: [unit] } }\n  - { id: pr, uses: git.pr }\n') });
    const i = await e.info();
    expect(i.notices).toEqual([{ code: 'pr_without_approval', stepId: 'pr' }]);
    expect(await e.trust(i, workflowTrustFiles(i))).toMatchObject({ ok: true });
  }, 60_000);
});
