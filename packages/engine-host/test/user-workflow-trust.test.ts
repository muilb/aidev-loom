// T-05-25 trên engine thật (F05 R2b, AC-05-20, INV-21): workflow của người dùng sửa ngoài app phải xem và xác nhận một lần, tính cả file
// prompt; file lệnh của repo vẫn phải được tin cậy.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiError, type AuditKeyring, type Workflow, workflowDraftHashInput, type WorkflowTrustInfo, workflowTrustFiles } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { type LayeredCatalog, workflowHash } from '@aidev/service-workflow-catalog';
import { acceptWorkflow } from '@aidev/service-workflow-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { workflowPort } from '../src/board.ts';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { userWorkflowTrust } from '../src/user-workflow-trust.ts';
import { userWorkflows } from '../src/user-workflows.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const flow = (id: string, title: string, prompt = 'prompt_file: prompts/a.md') =>
  `schema: aidev/workflow@1\nid: ${id}\ntitle: ${title}\nworkspace: none\nsteps:\n  - { id: s, uses: agent, with: { role: reviewer, profile: read-only, ${prompt} } }\n`;
const FIX = { 'workflows/sua.yaml': flow('sua', 'Sửa'), 'workflows/prompts/a.md': 'nội dung A' };

function put(root: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=An', '-c', 'user.email=an@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

/** `repo`: file của project; vắng → engine không có git, không có project. */
async function boot(files: Record<string, string> = FIX, repo?: Record<string, string>) {
  const home = tempHome();
  put(home, files);
  const workflowsDir = tempHome('aidev wf ');
  put(workflowsDir, { 'demo.yaml': flow('demo', 'Gốc', 'prompt: xem'), 'chat.yaml': flow('chat', 'Chat gốc', 'prompt: xem') });
  const providers = createProviderRegistry();
  const prompts: string[] = [];
  providers.register(createFakeProvider({ script: (input) => (prompts.push(input.prompt), echoScript(input)) }));
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(String(e));
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: repo ? defaultEngineGit(tempHome(), onError) : null, workflowsDir, onError });
  engines.push(engine);
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: never; error?: ApiError }>;
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as T;
  };
  await ok('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }], diversity: 'none' } } } });
  let projectId: string | undefined;
  const work = path.join(tempHome('aidev clone '), 'dự án');
  const commit = (body: Record<string, string>) => {
    put(work, body);
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'c');
    git(work, 'push', '-q');
  };
  if (repo) {
    const upstream = tempHome('aidev upstream ');
    git(upstream, 'init', '-q', '--bare', '-b', 'main');
    git(path.dirname(work), 'clone', '-q', upstream, work);
    git(work, 'config', 'user.name', 'Dev');
    git(work, 'config', 'user.email', 'dev@example.invalid');
    git(work, 'checkout', '-q', '-B', 'main');
    put(work, repo);
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'c');
    git(work, 'push', '-q', '-u', 'origin', 'main');
    projectId = (await ok<{ project: { id: string } }>('command', 'project.register', { path: work })).project.id;
  }
  const at = projectId === undefined ? {} : { projectId };
  const info = (id = 'sua') => ok<WorkflowTrustInfo>('query', 'workflow.trustInfo', { source: 'user', id, ...at });
  const trust = (i: WorkflowTrustInfo, over: object = {}) => send('command', 'workflow.trust', { source: 'user', id: i.workflow.id, configSha: i.configSha, files: workflowTrustFiles(i), ...at, ...over });
  const create = (workflowId = 'sua') => send('command', 'session.create', { workflowId, ...at });
  const preview = async (id = 'sua') => (await ok<{ trust: string }>('query', 'workflow.preview', { id, params: {}, ...at })).trust;
  const saved = () => engine.services.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'workflow_saved' ORDER BY id").all<{ p: string }>().map((r) => JSON.parse(r.p) as object);
  return { home, engine, errors, prompts, projectId, send, ok, commit, info, trust, create, preview, saved };
}
const blocked = (r: { error?: ApiError }) => [r.error?.code, r.error?.trust?.workflow?.source, r.error?.trust?.workflow?.files.map((f) => [f.kind, f.path, f.reason])];
const CHANGED = { ok: false, error: { code: 'conflict', reason: 'workflow_changed' } };

describe('T-05-25 xác nhận workflow của người dùng sửa ngoài app', () => {
  it('F05 R2b: chưa xác nhận thì chặn; xác nhận một lần thì chạy; sửa workflow hay prompt ngoài app thì hỏi lại', async () => {
    const e = await boot();
    expect(await e.preview()).toBe('untrusted');
    expect(blocked(await e.create())).toEqual(['trust_required', 'user', [['workflow', 'workflows/sua.yaml', 'new'], ['prompt', 'workflows/prompts/a.md', 'new']]]);
    const i = await e.info();
    expect(i).toMatchObject({ source: 'user', state: 'untrusted', configSha: null, file: { lastCommit: null }, prompts: [{ text: 'nội dung A', trust: 'new', lastCommit: null }] });
    expect(await e.trust(i)).toMatchObject({ ok: true });
    expect([await e.preview(), (await e.info()).state, (await e.create()).ok]).toEqual(['trusted', 'trusted', true]);
    expect(e.saved()).toEqual([{ id: 'sua', cause: 'confirmed', hash: createHash('sha256').update(workflowDraftHashInput({ yaml: FIX['workflows/sua.yaml'], prompts: [{ path: 'prompts/a.md', text: 'nội dung A' }] })).digest('hex') }]);

    put(e.home, { 'workflows/prompts/a.md': 'nội dung B' });
    expect(await e.preview()).toBe('untrusted');
    expect(blocked(await e.create())).toEqual(['trust_required', 'user', [['prompt', 'workflows/prompts/a.md', 'changed']]]);
    expect(await e.trust(await e.info())).toMatchObject({ ok: true });
    put(e.home, { 'workflows/sua.yaml': flow('sua', 'Sửa 2') });
    expect(blocked(await e.create())[2]).toEqual([['workflow', 'workflows/sua.yaml', 'changed']]);
    // Chỉ nhớ lần gần nhất: quay về bản cũ hơn cũng phải xem lại.
    put(e.home, FIX);
    expect(blocked(await e.create())[2]).toEqual([['prompt', 'workflows/prompts/a.md', 'changed']]);
    expect(e.errors).toEqual([]);
  });

  it('T-07-02, INV-21: criteria_file của bước review sửa ngoài app → phải xác nhận lại, như file prompt', async () => {
    const { home, engine } = await boot({ 'workflows/prompts/tc.md': 'tiêu chí A' });
    // Loại bước `review` chưa đăng ký nên danh mục chưa nạp được workflow này: thử thẳng cổng tạo session, file vẫn đọc trên đĩa.
    const workflow = { schema: 'aidev/workflow@1', id: 'soat', title: 'Soát', steps: [{ id: 'r', uses: 'review', with: { criteria_file: 'prompts/tc.md' } }] } as unknown as Workflow;
    const file = 'workflows/soat.yaml';
    const catalog = { find: () => Promise.resolve({ file }) } as unknown as LayeredCatalog;
    const { gate } = userWorkflowTrust({ services: engine.services, catalog, files: userWorkflows(home), git: null, onError: (e) => { throw e; } });
    const blockedFiles = async () => (await gate({ projectId: null, entry: { workflow } } as unknown as Parameters<typeof gate>[0]))?.error.trust?.workflow?.files ?? null;
    const criteria = 'workflows/prompts/tc.md';
    expect(await blockedFiles()).toMatchObject([{ path: file, reason: 'new' }, { kind: 'prompt', path: criteria, reason: 'new' }]);
    const files = [{ kind: 'workflow' as const, path: file, sha256: workflowHash(workflow) }, { kind: 'prompt' as const, path: criteria, sha256: createHash('sha256').update('tiêu chí A').digest('hex') }];
    acceptWorkflow(engine.services, { id: 'soat', files, cause: 'confirmed', draft: { yaml: 'x', prompts: [] } });
    expect(await blockedFiles()).toBeNull();
    put(home, { [criteria]: 'tiêu chí B' });
    expect(await blockedFiles()).toEqual([{ kind: 'prompt', path: criteria, reason: 'changed' }]);
  });

  it('F05 R2b (Bảng việc): thẻ dùng workflow chưa xác nhận, hoặc prompt vừa bị sửa ngoài app → máy tự lấy thẻ bỏ qua vì `workflow_untrusted`', async () => {
    const e = await boot(FIX, { 'a.txt': '1' });
    // Máy tự lấy thẻ hỏi đúng cổng này; `taker.test.ts` thử phần `workflow_untrusted` → không lấy.
    const look = () => workflowPort(e.engine.dispatch.bind(e.engine))(e.projectId ?? '', 'sua', null, 'S');
    expect(await look()).toMatchObject({ version: { source: 'user' }, blocked: 'workflow_untrusted' });
    expect(await e.trust(await e.info())).toMatchObject({ ok: true });
    expect(await look()).toMatchObject({ version: { source: 'user' }, blocked: null });
    put(e.home, { 'workflows/prompts/a.md': 'nội dung B' });
    expect(await look()).toMatchObject({ blocked: 'workflow_untrusted' });
  });

  it('INV-04: sửa prompt trên đĩa sau khi tạo session → bước chạy sau đó vẫn dùng chữ lúc tạo', async () => {
    const wait = '  - { id: cho, uses: approval, with: { title: xem, show: [memory] } }\n';
    const e = await boot({ ...FIX, 'workflows/sua.yaml': flow('sua', 'Sửa').replace('steps:\n', `steps:\n${wait}`) });
    expect(await e.trust(await e.info())).toMatchObject({ ok: true });
    const { session: { id } } = (await e.create()).output as unknown as { session: { id: string } };
    const get = () => e.ok<{ state: string; pendingApprovalId: string | null }>('query', 'session.get', { sessionId: id });
    await vi.waitFor(async () => expect((await get()).pendingApprovalId).toBeTruthy(), { timeout: 10_000 });
    put(e.home, { 'workflows/prompts/a.md': 'nội dung B' });
    await e.ok('command', 'approval.decide', { approvalId: (await get()).pendingApprovalId, decision: 'approve' });
    await vi.waitFor(async () => expect((await get()).state).toBe('succeeded'), { timeout: 10_000 });
    expect([e.prompts.length, e.prompts.join().includes('nội dung A'), e.prompts.join().includes('nội dung B')]).toEqual([1, true, false]);
  });

  it('INV-21: đổi giữa lúc xem và lúc xác nhận, thiếu hay thừa file → conflict, không ghi gì', async () => {
    const e = await boot();
    const i = await e.info();
    const files = workflowTrustFiles(i) ?? [];
    expect(await e.trust(i, { files: files.slice(0, 1) })).toMatchObject(CHANGED);
    expect(await e.trust(i, { files: [...files, { kind: 'prompt', path: 'workflows/prompts/b.md', sha256: 'a'.repeat(64) }] })).toMatchObject(CHANGED);
    put(e.home, { 'workflows/prompts/a.md': 'khác' });
    expect(await e.trust(i)).toMatchObject(CHANGED);
    fs.rmSync(path.join(e.home, 'workflows/sua.yaml'));
    expect(await e.trust(i)).toMatchObject(CHANGED);
    expect(e.saved()).toEqual([]);
  });

  it('INV-21: prompt thiếu hoặc trỏ ra ngoài thư mục → không xác nhận được, không chạy được', async () => {
    const e = await boot({ 'workflows/thieu.yaml': flow('thieu', 'Thiếu'), 'workflows/ngoai.yaml': flow('ngoai', 'Ngoài', 'prompt_file: ../aidev.db') });
    for (const [id, problem] of [['thieu', 'missing'], ['ngoai', 'invalid_path']] as const) {
      const i = await e.info(id);
      expect([i.prompts[0], workflowTrustFiles(i)]).toMatchObject([{ status: 'unreadable', problem }, null]);
      expect(blocked(await e.create(id))[0]).toBe('trust_required');
    }
  });

  it('settings.update không ghi được bản đã chấp nhận; dòng hỏng thì phải xác nhận lại', async () => {
    const e = await boot();
    expect(await e.send('command', 'settings.update', { 'workflows.accepted': {} })).toMatchObject({ ok: false });
    await e.trust(await e.info());
    e.engine.services.db.prepare("UPDATE settings SET value_json = 'hỏng' WHERE key = 'workflows.accepted'").run();
    expect(await e.preview()).toBe('untrusted');
  });

  it('Chat luôn là bản có sẵn, dù người dùng có file cùng id', async () => {
    const e = await boot({ 'workflows/chat.yaml': flow('chat', 'Chat của tôi', 'prompt: khác') });
    expect(await e.ok('query', 'workflow.get', { id: 'chat' })).toMatchObject({ source: 'built-in' });
  });

  it('AC-05-20 (nguồn user): xác nhận hiện cả file lệnh của repo; lệnh đổi ở repo thì chặn lại', async () => {
    const files = { 'workflows/sua.yaml': flow('sua', 'Sửa', 'prompt: "/kiem lại"') };
    const e = await boot(files, { 'a.txt': '1', '.claude/commands/kiem.md': 'kiểm tra' });
    expect(blocked(await e.create())[2]).toEqual([['workflow', 'workflows/sua.yaml', 'new'], ['command', '.claude/commands/kiem.md', 'new']]);
    const i = await e.info();
    expect(i.commands).toMatchObject([{ command: 'kiem', text: 'kiểm tra', trust: 'new', lastCommit: { author: expect.stringContaining('An') as string } }]);
    expect(await e.trust(i)).toMatchObject({ ok: true });
    expect([await e.preview(), (await e.create()).error]).toEqual(['trusted', undefined]);

    e.commit({ '.claude/commands/kiem.md': 'việc khác' });
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    expect(await e.preview()).toBe('untrusted');
    expect(blocked(await e.create())[2]).toEqual([['command', '.claude/commands/kiem.md', 'changed']]);
  });
});
