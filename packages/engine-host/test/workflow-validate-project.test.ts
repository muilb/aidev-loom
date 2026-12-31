// T-05-21 trên engine thật + git thật (F05 R11, AC-05-14): `workflow.validate` kiểm tham chiếu theo project ở commit cấu hình, cùng phép
// kiểm với `session.create`; chưa chọn project thì chỉ cảnh báo.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, type WorkflowDraftIssue, WorkflowValidateOutputSchema } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function put(root: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

function repo(files: Record<string, string> = {}): string {
  const work = tempHome('aidev validate ');
  git(work, 'init', '-q', '-b', 'main');
  put(work, { 'a.txt': '1\n', ...files });
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'một');
  return work;
}

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

type Res = { ok: boolean; output?: unknown; error?: { code: string; reason?: string; fieldErrors?: Record<string, string> } };

function boot(builtIn: Record<string, string> = {}) {
  const errors: string[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(String(e)));
  if (!g) throw new Error('không có git');
  const workflowsDir = tempHome('aidev wf ');
  put(workflowsDir, builtIn);
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, workflowsDir, hiddenWorkflows: [], appVersion: '2.0.0', onError: (e) => errors.push(String(e)) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const register = async (work: string) => {
    const r = await call('command', 'project.register', { path: work });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return (r.output as { project: { id: string } }).project.id;
  };
  const issues = async (yaml: string, projectId?: string): Promise<WorkflowDraftIssue[]> => {
    const r = await call('query', 'workflow.validate', { yaml, ...(projectId === undefined ? {} : { projectId }) });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return WorkflowValidateOutputSchema.parse(r.output).issues;
  };
  const brief = async (yaml: string, projectId?: string) =>
    (await issues(yaml, projectId)).map((i) => [i.line, i.severity, i.code, ...(i.suggestion === undefined ? [] : [i.suggestion])]);
  return { engine, call, register, issues, brief, errors };
}

const HEAD = 'schema: aidev/workflow@1\nid: thu\ntitle: Thử\nsteps:\n';
const agent = (role: string, more = '') => `  - id: xem\n    uses: agent\n    with:\n      role: ${role}\n      profile: read-only\n      prompt: "xem"\n${more}`;
const check = (...names: string[]) => `  - id: test\n    uses: check\n    with:\n      checks:\n${names.map((n) => `        - ${n}\n`).join('')}`;
const CHECKS = (name: string) => `schema: aidev/checks@1\nchecks:\n  ${name}:\n    run: node --version\n    timeout: 60\n`;
const ROLES = 'schema: aidev/roles@1\nroles:\n  docs:\n    base: assistant\n    label: Docs\n';

describe('engine-host: workflow.validate theo project (T-05-21)', () => {
  it('AC-05-14: bước check `lint`: project A có → hợp lệ; project B không có → lỗi đúng dòng, có gợi ý; không chọn → chỉ cảnh báo', async () => {
    const { register, brief, errors } = boot();
    const [a, b, c] = [await register(repo({ '.aidev/checks.yaml': CHECKS('lint') })), await register(repo({ '.aidev/checks.yaml': CHECKS('lints') })), await register(repo())];
    const yaml = `${HEAD}${check('lint')}`;
    expect(await brief(yaml, a)).toEqual([]);
    expect(await brief(yaml, b)).toEqual([[9, 'error', 'check_unknown', 'lints']]);
    // Không có `checks.yaml`: lỗi ở dòng `checks`, không có tên nào để gợi ý.
    expect(await brief(yaml, c)).toEqual([[8, 'error', 'checks_missing']]);
    expect(await brief(yaml)).toEqual([[8, 'warning', 'checks_need_project']]);
    expect(errors).toEqual([]);
  });

  it('F05 R11: vai trò tuỳ chỉnh của project; chưa khai báo → lỗi đúng dòng; chưa chọn project → cảnh báo; đọc ở commit, không đọc working tree', async () => {
    const { call, register, brief } = boot();
    const work = repo({ '.aidev/roles.yaml': ROLES });
    const id = await register(work);
    expect(await brief(`${HEAD}${agent('docs')}`, id)).toEqual([]);
    expect(await brief(`${HEAD}${agent('dosc')}`, id)).toEqual([[8, 'error', 'role_undeclared', 'docs']]);
    expect(await brief(`${HEAD}${agent('docs')}`)).toEqual([[8, 'warning', 'role_undeclared']]);
    put(work, { '.aidev/roles.yaml': ROLES.replace('docs:', 'khac:') });
    expect(await brief(`${HEAD}${agent('docs')}`, id)).toEqual([]);
    // Vai trò cấp app dùng được khi chưa chọn project; vai trò gốc không bao giờ bị cảnh báo.
    expect(await call('command', 'role.save', { id: 'viet', base: 'assistant', label: 'Viết' })).toMatchObject({ ok: true });
    for (const role of ['viet', 'reviewer']) expect(await brief(`${HEAD}${agent(role)}`), role).toEqual([]);
    expect(await brief(`${HEAD}${agent('vietj')}`)).toEqual([[8, 'warning', 'role_undeclared', 'viet']]);
  });

  it('F05 R11: restrict.providers chặn hết agent của bước → lỗi ở dòng agent (hoặc role khi bước không khai agent); chưa chọn project → cảnh báo', async () => {
    const { call, register, issues, brief } = boot();
    const id = await register(repo({ '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict:\n  providers: [claude]\n' }));
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
    const own = `${HEAD}${agent('reviewer', '      agent: fake/fake-large\n')}`;
    const [issue] = await issues(own, id);
    expect(issue).toMatchObject({ line: 11, severity: 'error', code: 'team_restricted', path: ['steps', 0, 'with', 'agent'] });
    expect(issue?.message).toContain('claude');
    expect(await brief(`${HEAD}${agent('reviewer')}`, id)).toEqual([[8, 'error', 'team_restricted']]);
    const review = `${HEAD}${agent('assistant', '      agent: claude/x\n')}  - id: soat\n    uses: review\n    with:\n      reviewers:\n        - agent: claude/x\n        - agent: fake/fake-large\n`;
    expect((await issues(review, id)).filter((x) => x.code === 'team_restricted').map((x) => [x.code, x.path, x.message])).toEqual([['team_restricted', ['steps', 1, 'with', 'reviewers', 1], 'bước soat, reviewer 2: ràng buộc nhóm chỉ cho provider claude']]);
    // Còn provider được phép trong chuỗi: máy chưa cài hay chưa đăng nhập không phải lỗi của workflow.
    expect(await brief(own.replace('fake/fake-large', '[fake/fake-large, claude/x]'), id)).toEqual([]);
    expect(await brief(own)).toEqual([[11, 'warning', 'agent_needs_project']]);
  });

  it('F05 R11: requires không thoả, file ràng buộc hỏng, checks.yaml hỏng → lỗi rõ, các lỗi khác của bản đang soạn vẫn hiện', async () => {
    const { register, issues, brief } = boot();
    const old = await register(repo({ '.aidev/project.yaml': 'schema: aidev/project@1\nrequires: ">=99.0.0"\n' }));
    const [unmet] = await issues(`${HEAD}${agent('reviewer')}`, old);
    expect(unmet).toMatchObject({ line: 1, severity: 'error', code: 'requires_unmet', path: [] });
    expect(unmet?.message).toContain('>=99.0.0');
    const bad = await register(repo({ '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict: 5\n', '.aidev/checks.yaml': 'a: [\n' }));
    expect(await brief(`${HEAD}${agent('khong-co')}${check('lint')}  - id: x\n    uses: chek\n`, bad)).toEqual([
      [1, 'error', 'constraints_invalid'], [8, 'error', 'role_undeclared'], [14, 'error', 'checks_invalid'], [17, 'error', 'unknown_step_type', 'check'],
    ]);
    expect((await issues(`${HEAD}${check('lint')}`, bad)).map((i) => i.message)).toContainEqual(expect.stringContaining('YAML không đọc được'));
  });

  it('F05 R11: project không tồn tại → not_found; repo không đọc được → một lỗi ở dòng 1, không ném', async () => {
    const { call, register, brief } = boot();
    const yaml = `${HEAD}${agent('reviewer')}`;
    expect(await call('query', 'workflow.validate', { yaml, projectId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'project_not_found' } });
    const work = repo();
    const id = await register(work);
    fs.rmSync(work, { recursive: true, force: true });
    const got = await brief(yaml, id);
    expect(got).toEqual([[1, 'error', 'project_unreadable']]);
  });

  it('F05 R11: có worktree → đọc ở base của session (`origin/main`), không ở branch local; vai trò gốc sai profile chỉ báo một lần', async () => {
    const { register, brief } = boot();
    const work = tempHome('aidev clone ');
    git(work, 'clone', '-q', repo({ '.aidev/checks.yaml': CHECKS('lint') }), '.');
    put(work, { '.aidev/checks.yaml': CHECKS('khac') });
    git(work, 'commit', '-q', '-am', 'chưa push');
    const id = await register(work);
    const write = (role: string) => `${HEAD}${agent(role).replace('read-only', 'workspace-write')}${check('lint')}`;
    expect(await brief(write('implementer'), id)).toEqual([]);
    expect(await brief(write('reviewer'), id)).toEqual([[8, 'error', 'role_needs_implementer']]);
    expect(await brief(write('reviewer'))).toEqual([[8, 'error', 'role_needs_implementer'], [14, 'warning', 'checks_need_project']]);
  });

  it('AC-05-14, F02 R7: lỗi lúc soạn và lúc tạo session ở cùng chỗ (cùng phép kiểm)', async () => {
    const yaml = `${HEAD}${agent('docs')}${check('lint', 'khac')}`;
    const { call, register, issues } = boot({ 'thu.yaml': yaml, 'vai.yaml': `${HEAD.replace('id: thu', 'id: vai')}${agent('khong-co')}` });
    const id = await register(repo({ '.aidev/checks.yaml': CHECKS('lint'), '.aidev/roles.yaml': ROLES }));
    const info = (await call('query', 'project.trustInfo', { projectId: id })).output as { configSha: string; commandsHash: string };
    expect(await call('command', 'project.trust', { projectId: id, configSha: info.configSha, commandsHash: info.commandsHash })).toMatchObject({ ok: true });
    const paths = async (text: string) => (await issues(text, id)).filter((i) => i.severity === 'error').map((i) => i.path.join('.'));
    for (const [workflowId, text] of [['thu', yaml], ['vai', `${HEAD}${agent('khong-co')}`]] as const) {
      const created = await call('command', 'session.create', { workflowId, projectId: id });
      expect(created.ok).toBe(false);
      expect(Object.keys(created.error?.fieldErrors ?? {}), JSON.stringify(created.error)).toEqual(await paths(text));
    }
  });
});
