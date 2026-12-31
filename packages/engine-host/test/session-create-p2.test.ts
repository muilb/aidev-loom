// T-02-06: `session.create` Phase 2 (F02 R5, R6b, R7) trên engine thật + git thật + remote bare cục bộ + provider-fake, với
// workflow built-in `implement` và workflow test `fix-ticket`: chạy tới bước đầu không cần thao tác thêm (AC-02-01), tham số
// sai (AC-02-02), worktree không project (AC-02-05), cần tin cậy lại (AC-02-13), budget (AC-02-14), base remote / local,
// thiếu danh tính git (R7). Mọi trường hợp bị chặn: không tạo session.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_DECISION_BUDGET, type AgentEvent, type AgentRunInput, type AuditKeyring, type WorkspacePin } from '@aidev/contracts';
import { FIX_TICKET_WORKFLOW } from '@aidev/contracts/testing';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInWorkflowsDir, defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { fixture, pushCommits } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const CHAIN = { chain: [{ provider: 'fake', model: 'fake-large' }] };
/** Trần mặc định của app (02 §14.2). */
const CAP = { tokens: 2_000_000, turns: 200, minutes: 240 };
const REQUEST = 'Thêm validate email';

type Budget = { tokens: number; turns: number; minutes: number | null };
type Session = { id: string; title: string; request: string | null; state: string; budget: Budget; workflow: { id: string } };
type Res = { ok: boolean; output?: Record<string, unknown>; error?: Record<string, unknown> };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const checksYaml = (run: string) => `schema: aidev/checks@1\nchecks:\n  unit: { run: "${run}", timeout: 60 }\n`;

/** Project là clone của remote bare; `push(file, text)` = đồng đội đẩy commit lên `main` của remote, trả sha. */
function project(remote: boolean) {
  const root = fixture('aidev tạo session ', remote ? '' : 'không remote', (home) => {
    const repo = path.join(home, 'dự án');
    fs.mkdirSync(path.join(repo, '.aidev'), { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 'Dev');
    git(repo, 'config', 'user.email', 'dev@example.invalid');
    fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), checksYaml('git --version'));
    fs.writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1;\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'một');
    if (!remote) return;
    const bare = path.join(home, 'remote.git');
    git(home, 'init', '-q', '--bare', '-b', 'main', bare);
    git(repo, 'remote', 'add', 'origin', bare);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
  });
  const repo = path.join(root, 'dự án');
  return { repo, push: (file: string, text: string) => pushCommits(path.join(root, 'remote.git'), [{ [file]: text }]), localSha: git(repo, 'rev-parse', 'main') };
}

const done = (input: AgentRunInput): FakeStep[] => {
  const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 };
  const events: AgentEvent[] = [
    { type: 'text', text: 'xong' },
    { type: 'usage', scope: 'call', ...usage },
    { type: 'usage', scope: 'session_total', ...usage },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: 'xong' },
  ];
  return events.map((event) => ({ kind: 'event', event }));
};

/** Engine thật + project đã đăng ký và tin cậy. Agent giả: `plan` trả lời, `code` (được ghi) sửa `a.ts`. */
async function boot(o: { remote: boolean } = { remote: true }) {
  const p = project(o.remote);
  const errors: unknown[] = [];
  const home = tempHome();
  const real = defaultEngineGit(home, (e) => errors.push(e));
  if (!real) throw new Error('không có git');
  const wfDir = tempHome('aidev wf ');
  fs.cpSync(builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) ?? '', wfDir, { recursive: true });
  // JSON là YAML hợp lệ: cùng fixture với UI và CLI.
  fs.writeFileSync(path.join(wfDir, 'fix-ticket.yaml'), JSON.stringify(FIX_TICKET_WORKFLOW));
  // Không khai `workspace`: bước workspace-write → mặc định `worktree` (02 §3.2).
  fs.writeFileSync(path.join(wfDir, 'implicit.yaml'), JSON.stringify({
    schema: 'aidev/workflow@1', id: 'implicit', title: 'Worktree mặc định', input: { request: 'required' },
    steps: [{ id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt: 'sửa' } }],
  }));
  const inputs: AgentRunInput[] = [];
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({
    script: (input) => {
      inputs.push(input);
      if (input.profile === 'workspace-write') fs.writeFileSync(path.join(input.cwd, 'a.ts'), 'export const a = 2;\n');
      return done(input);
    },
  }));
  const engine = startEngine({
    aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: { ...real, gh: null }, workflowsDir: wfDir, hiddenWorkflows: [],
    onError: (e) => errors.push(e),
  });
  engines.push(engine);
  const db = engine.services.db;
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const roles = Object.fromEntries(['assistant', 'planner', 'implementer'].map((r) => [r, CHAIN]));
  expect(await call('command', 'settings.update', { agents: { roles } })).toMatchObject({ ok: true });
  const reg = await call('command', 'project.register', { path: p.repo });
  expect(reg.error).toBeUndefined();
  const { project: info, trust } = reg.output as { project: { id: string }; trust: { configSha: string; commandsHash: string } };
  const projectId = info.id;
  expect((await call('command', 'project.trust', { projectId, configSha: trust.configSha, commandsHash: trust.commandsHash })).error).toBeUndefined();

  /** `session.create` của `implement` trong project; `extra` thêm / thay trường (`projectId: undefined` = không project). */
  const create = (extra: Record<string, unknown> = {}) =>
    call('command', 'session.create', { workflowId: 'implement', projectId, request: REQUEST, ...extra });
  const created = async (extra: Record<string, unknown> = {}): Promise<Session> => {
    const r = await create(extra);
    expect(r.error).toBeUndefined();
    return (r.output as { session: Session }).session;
  };
  /** Bị chặn: đúng lỗi, không có dòng `sessions` hay event `session_created` mới. */
  const count = () => db.prepare("SELECT (SELECT COUNT(*) FROM sessions) AS s, (SELECT COUNT(*) FROM events WHERE type = 'session_created') AS e").get();
  const blocked = async (extra: Record<string, unknown>, error: Record<string, unknown>) => {
    const before = count();
    const r = await create(extra);
    expect(r).toMatchObject({ ok: false, error });
    expect(count()).toEqual(before);
    return r.error as Record<string, unknown>;
  };
  const get = async (sessionId: string) => (await call('query', 'session.get', { sessionId })).output as unknown as Session & { waitingFor: string | null; currentStepId: string | null };
  const pin = (id: string) =>
    JSON.parse(db.prepare('SELECT workspace_pin_json AS p FROM sessions WHERE id = ?').get<{ p: string }>(id)?.p ?? 'null') as WorkspacePin;
  return { ...p, projectId, db, call, create, created, blocked, get, pin, inputs, errors };
}

describe('engine-host — session.create Phase 2 (T-02-06)', () => {
  it('AC-02-01 (engine): implement + yêu cầu → đúng request, workflowId, tiêu đề; tự chạy từ bước đầu tới chỗ cần duyệt, không cần lệnh nào thêm', async () => {
    const e = await boot();
    const s = await e.created();
    expect(s).toMatchObject({ request: REQUEST, title: REQUEST, workflow: { id: 'implement' }, budget: { tokens: 2_000_000, turns: 200, minutes: 60 } });
    // Chỉ hỏi trạng thái từ đây: `plan` → `code` → `commit` → `test` → dừng ở `approve`.
    await vi.waitFor(async () => expect(await e.get(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'approval', currentStepId: 'approve' }), { timeout: 60_000, interval: 50 });
    const runs = e.db.prepare('SELECT step_id AS id, state FROM step_runs WHERE session_id = ? ORDER BY rowid').all<{ id: string; state: string }>(s.id);
    expect(runs[0]).toEqual({ id: 'plan', state: 'passed' });
    expect(e.inputs[0]).toMatchObject({ profile: 'read-only' });
    expect(e.inputs[0]?.prompt).toContain(REQUEST);
    expect(e.errors).toEqual([]);
  }, 120_000);

  it('T-12-63, F12 R2b: project không có remote, commit đổi lệnh check ở máy → bị chặn và project thành "cần tin cậy lại"; tin cậy lại → tạo được', async () => {
    const e = await boot({ remote: false });
    const state = async () => ((await e.call('query', 'projects.list', {})).output as { items: { project: { trust: { state: string } } }[] }).items.map((i) => i.project.trust.state);
    expect(await state()).toEqual(['trusted']);
    fs.writeFileSync(path.join(e.repo, '.aidev/checks.yaml'), checksYaml('git status'));
    git(e.repo, 'commit', '-qam', 'đổi lệnh');
    await e.blocked({}, { code: 'trust_required', trust: { changed: [{ after: { run: 'git status' } }] } });
    expect(await state()).toEqual(['needs_retrust']);
    const info = (await e.call('query', 'project.trustInfo', { projectId: e.projectId })).output as { configSha: string; commandsHash: string };
    expect(info.configSha).toBe(git(e.repo, 'rev-parse', 'main'));
    expect((await e.call('command', 'project.trust', { projectId: e.projectId, configSha: info.configSha, commandsHash: info.commandsHash })).error).toBeUndefined();
    expect(await state()).toEqual(['trusted']);
    await e.created();
  }, 120_000);

  it('AC-02-02 (engine): fix-ticket nhập abc → validation_failed tại params.ticket, không tạo session; đúng mẫu → tạo được', async () => {
    const e = await boot();
    const ticket = (v: string) => ({ workflowId: 'fix-ticket', request: undefined, params: { ticket: v } });
    await e.blocked(ticket('abc'), { code: 'validation_failed', fieldErrors: { 'params.ticket': 'pattern' } });
    expect(await e.created(ticket('AB-12'))).toMatchObject({ title: 'Sửa lỗi theo ticket — AB-12', workflow: { id: 'fix-ticket' } });
  }, 60_000);

  it('AC-02-05 (engine): workflow worktree (khai rõ hoặc mặc định vì có bước ghi file) không project → project_required, không tạo session', async () => {
    const e = await boot();
    for (const workflowId of ['implement', 'implicit']) {
      await e.blocked({ workflowId, projectId: undefined }, { code: 'validation_failed', reason: 'project_required' });
    }
    // Workflow không worktree không cần project.
    expect(await e.created({ workflowId: 'chat', projectId: undefined })).toMatchObject({ workflow: { id: 'chat' } });
  }, 60_000);

  it('AC-02-13 (engine): đồng đội đổi lệnh check trên origin/main → trust_required kèm diff, không tạo session; tin cậy lại → tạo được', async () => {
    const e = await boot();
    const sha = e.push('.aidev/checks.yaml', checksYaml('git status'));
    const err = await e.blocked({}, {
      code: 'trust_required', trust: { changed: [{ before: { run: 'git --version' }, after: { name: 'unit', run: 'git status' } }] },
    });
    const { projectId } = err['trust'] as { projectId: string };
    const info = (await e.call('query', 'project.trustInfo', { projectId })).output as { configSha: string; commandsHash: string };
    expect(info.configSha).toBe(sha);
    expect((await e.call('command', 'project.trust', { projectId, configSha: info.configSha, commandsHash: info.commandsHash })).error).toBeUndefined();
    expect(e.pin((await e.created()).id).baseSha).toBe(sha);
  }, 90_000);

  it('AC-02-14 (engine), F02 R6b: trần 2M — đặt 1M → budget session 1M; đặt 3M → budget_over_cap tại trường; workflow khai vượt trần → từ chối, hạ trường đó ≤ trần → tạo được', async () => {
    const e = await boot();
    const s = await e.created({ budget: { tokens: 1_000_000 } });
    const budget = { tokens: 1_000_000, turns: 200, minutes: 60 };
    expect(s.budget).toEqual({ ...budget, decisions: DEFAULT_DECISION_BUDGET });
    expect((await e.get(s.id)).budget).toEqual({ ...budget, decisions: DEFAULT_DECISION_BUDGET });
    const ev = e.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'session_created' AND session_id = ?").get<{ p: string }>(s.id);
    expect(JSON.parse(ev?.p ?? '{}')).toMatchObject({ workflowId: 'implement', budget });
    const over = (...f: string[]) => ({ code: 'validation_failed', reason: 'budget_over_cap', fieldErrors: Object.fromEntries(f.map((k) => [`budget.${k}`, 'over_cap'])) });
    await e.blocked({ budget: { tokens: 3_000_000 } }, over('tokens'));
    // Budget workflow là mặc định, trần là trần app (Q2-F02-3, Owner chốt 2026-12-21): đặt trên 60 phút của `implement` được.
    expect((await e.created({ budget: { minutes: 240 } })).budget.minutes).toBe(240);

    // Hạ trần dưới mức `implement` khai (2 000 000 token, 60 phút).
    const cap = { ...CAP, tokens: 1_500_000, minutes: 30 };
    expect(await e.call('command', 'settings.update', { budget: { session: cap } })).toMatchObject({ ok: true });
    await e.blocked({}, over('tokens', 'minutes'));
    await e.blocked({ budget: { tokens: 1_500_000 } }, over('minutes'));
    expect((await e.created({ budget: { tokens: 1_500_000, minutes: 30 } })).budget).toEqual({ ...cap, decisions: DEFAULT_DECISION_BUDGET });
  }, 90_000);

  it('F02 R7, F10 R1: base vắng → origin/main vừa fetch; base local → commit local; ghi vào session để tạo worktree', async () => {
    const e = await boot();
    const newSha = e.push('a.ts', 'export const a = 3;\n');
    expect(e.pin((await e.created()).id)).toMatchObject({ baseRef: 'origin/main', baseBranch: 'main', baseSha: newSha });
    expect(e.pin((await e.created({ base: { kind: 'local', branch: 'main' } })).id)).toMatchObject({ baseRef: 'main', baseSha: e.localSha });
    await e.blocked({ base: { kind: 'local', branch: 'khong-co' } }, { code: 'validation_failed', reason: 'base_unavailable' });
  }, 90_000);

  it('F02 R7, AC-10-16, AC-12-31 (engine): mất danh tính git → implement bị chặn identity_missing, chat vẫn tạo được; đặt lại git config → tạo được ngay', async () => {
    const e = await boot();
    // Giá trị rỗng ở repo che cấu hình global của máy; giữ user.email (namespace lấy từ đó).
    git(e.repo, 'config', 'user.name', '');
    await e.blocked({}, { code: 'validation_failed', reason: 'identity_missing' });
    await e.created({ workflowId: 'chat' });
    git(e.repo, 'config', 'user.name', 'Dev');
    await e.created();
  }, 90_000);
});
