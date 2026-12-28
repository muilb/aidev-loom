// T-06-52 (AC-06-17, 02 §7.3): engine thật + git thật — bộ kiểm lệnh shell đã nối vào chuỗi guard: lệnh Bash / PowerShell trong
// worktree qua được, đọc / ghi ngoài phạm vi vẫn bị chặn. Kiểm cả ở lượt agent của session (worktree riêng) lẫn `guard.test`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AuditKeyring, GuardTestOutput } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { shellVars } from '../src/shell-inspector.ts';
import { tempHome } from './helpers.ts';

const T = { timeout: 60_000 };
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const WORKFLOW = [
  'schema: aidev/workflow@1', 'id: write', 'title: Ghi file', 'workspace: worktree', 'steps:',
  '  - { id: code, uses: agent, with: { role: implementer, profile: workspace-write, prompt: làm } }', '',
].join('\n');

type Call = readonly [tool: 'Bash' | 'PowerShell', command: string];

/** Engine với một repo đã đăng ký; provider giả gọi lần lượt `calls(repo)` ở bước `workspace-write`. */
async function setup(calls: (repo: string) => readonly Call[] = () => []) {
  const root = tempHome('shell guard ');
  const repo = path.join(root, 'du an');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  fs.writeFileSync(path.join(repo, 'test.js'), "console.log('ok');\n");
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'x');
  const workflowsDir = path.join(root, 'wf');
  fs.mkdirSync(workflowsDir);
  fs.writeFileSync(path.join(workflowsDir, 'write.yaml'), WORKFLOW);
  const errors: unknown[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const providers = createProviderRegistry();
  const commands = calls(repo);
  /** Tầng chặn từng lệnh theo guard mà lượt nhận được; `null` = qua. */
  const seen: (string | null)[] = [];
  const fake = createFakeProvider({
    script: [
      ...commands.map(([name, command], i) => ({ kind: 'event' as const, event: { type: 'tool_call' as const, id: `t${i}`, name, input: { command } } })),
      { kind: 'event', event: { type: 'done', sdkSessionId: 'f', finalText: 'xong' } },
    ],
  });
  providers.register({
    ...fake,
    async *run(input) {
      const guard = input.toolGuard;
      if (!guard) throw new Error('lượt không có toolGuard');
      yield* fake.run({
        ...input,
        async toolGuard(c) {
          const d = await guard(c);
          seen.push(d.decision === 'deny' ? d.rule : null);
          return d;
        },
      });
    },
  });
  const aidevHome = tempHome();
  const engine = startEngine({ aidevHome, keyring: RING, dbFile: ':memory:', providers, git: { ...g, gh: null }, workflowsDir, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async <R>(name: string, input: unknown): Promise<R> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'command', name, input } as never)) as { ok: boolean; output?: R; error?: unknown };
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as R;
  };
  await call('settings.update', { agents: { roles: { implementer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
  const projectId = (await call<{ project: { id: string } }>('project.register', { path: repo })).project.id;
  const db = engine.services.db;
  /** Chạy session trong worktree riêng; trả kết quả từng lệnh, đã khớp với event `tool_blocked`. */
  const run = async (): Promise<(string | null)[]> => {
    const { session } = await call<{ session: { id: string } }>('session.create', { workflowId: 'write', projectId });
    const row = () => db.prepare('SELECT state AS s, workspace_json AS w FROM sessions WHERE id = ?').get<{ s: string; w: string | null }>(session.id);
    await expect.poll(() => row()?.s, { timeout: 40_000 }).toMatch(/completed|failed/);
    expect(row()?.w, 'session phải có worktree riêng').toBeTruthy();
    const events = db.prepare("SELECT payload_json AS p FROM events WHERE type = 'tool_blocked' AND session_id = ? ORDER BY id").all<{ p: string }>(session.id);
    expect(events.map((e) => (JSON.parse(e.p) as { rule: string }).rule)).toEqual(seen.filter((x) => x !== null));
    return seen;
  };
  const test = (tool: Call[0], command: string) => call<GuardTestOutput>('guard.test', { projectId, tool, input: { command } });
  return { repo, call, run, test };
}
const brief = (o: GuardTestOutput) => o.layers.map((l) => `${l.layer}=${l.decision}`);
const PASS = ['profile=allow', 'sensitive=allow', 'read_scope=allow'];

describe('T-06-52: lệnh shell của agent ở session có worktree', () => {
  const inside: Call[] = [
    ['Bash', 'node test.js'], ['PowerShell', 'node test.js'], ['Bash', 'git status && git diff'], ['Bash', 'cat test.js | head -n 5 > out.txt'],
    ['PowerShell', 'Get-Content ./test.js'],
    // T-06-54: git thường ngày, lời ghi commit nhiều dòng.
    ['Bash', "git add -A && git commit -m \"$(cat <<'EOF'\nsửa a/b\n\ndon't dùng `x`\nEOF\n)\""], ['PowerShell', "git commit -m @'\nsửa a\n\nb\n'@"],
    ['Bash', 'git switch -c moi && git stash && git stash apply'], ['PowerShell', 'git fetch origin; git rebase main'],
  ];
  it('AC-06-17: chạy test, git, đọc / ghi trong worktree → không lệnh nào bị chặn', T, async () => {
    const t = await setup(() => inside);
    expect(await t.run()).toEqual(inside.map(() => null));
  });

  it('AC-06-17: đọc mục nhạy cảm, đọc / ghi ngoài worktree (kể cả checkout chính), code inline đọc file, lệnh không phân tích được, lệnh remote → bị chặn', T, async () => {
    const t = await setup((repo) => {
      const main = repo.replace(/\\/g, '/');
      return [
        ['Bash', 'cat ~/.ssh/id_rsa'], ['Bash', 'cat $HOME/.ssh/id_rsa'], ['PowerShell', 'Get-Content "$env:USERPROFILE\\.ssh\\id_rsa"'],
        ['Bash', `cat "${main}/test.js"`], ['Bash', `echo x > "${main}/pwn.txt"`], ['Bash', 'cat ../../aidev.db'],
        ['Bash', `node -e "console.log(require('fs').readFileSync('test.js','utf8'))"`], ['PowerShell', 'cat $env:GH_TOKEN'],
        ['Bash', 'git push origin HEAD'], ['PowerShell', 'git push origin HEAD'], ['Bash', 'gh pr create'], ['PowerShell', 'gh pr create'], ['Bash', 'git credential fill'],
        // T-06-54: alias, nhánh / stash dùng chung với repo chính, file `.git` của worktree.
        ['Bash', 'git co main'], ['PowerShell', 'git co main'], ['Bash', 'git branch -D x'], ['PowerShell', 'git stash drop'], ['Bash', 'echo x > .git'],
      ];
    });
    expect(await t.run()).toEqual(['sensitive', 'sensitive', 'sensitive', 'readScope', 'readScope', 'sensitive', 'shell', 'shell', ...Array<string>(9).fill('shell'), 'readScope']);
  });
});

describe('T-06-52: "Thử guard" dùng cùng bộ kiểm', () => {
  it('AC-06-17: lệnh trong project qua mọi tầng; lệnh đọc ngoài phạm vi dừng đúng tầng; unrestricted vẫn chặn mục nhạy cảm và ghi ra ngoài', T, async () => {
    const t = await setup();
    const outside = path.join(tempHome('shell guard ngoai '), 'a.txt').replace(/\\/g, '/');
    for (const tool of ['Bash', 'PowerShell'] as const) expect(brief(await t.test(tool, 'node test.js')), tool).toEqual(PASS);
    expect(brief(await t.test('Bash', 'cat ~/.ssh/id_rsa'))[1]).toBe('sensitive=deny');
    expect(brief(await t.test('Bash', `cat "${outside}"`))[2]).toBe('read_scope=deny');
    await t.call('settings.update', { security: { readScope: 'unrestricted' } });
    expect(brief(await t.test('Bash', `cat "${outside}"`))).toEqual(PASS);
    expect(brief(await t.test('Bash', `echo x > "${outside}"`))[2]).toBe('read_scope=deny');
    expect(brief(await t.test('Bash', 'cat ~/.ssh/id_rsa'))[1]).toBe('sensitive=deny');
  });
});

describe('T-06-52: biến môi trường bộ kiểm mở được', () => {
  const home = 'C:\\Users\\dev';
  it('đúng allowlist env của process agent: không có biến lạ, biến xác thực, danh sách PATH', () => {
    const vars = shellVars({ Path: 'C:\\a;C:\\b', PATHEXT: '.EXE', AppData: `${home}\\AppData\\Roaming`, TEMP: '', GH_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', MY_DIR: 'src' }, home);
    expect(vars).toMatchObject({ APPDATA: `${home}\\AppData\\Roaming`, HOME: home });
    for (const k of ['PATH', 'PATHEXT', 'TEMP', 'GH_TOKEN', 'ANTHROPIC_API_KEY', 'MY_DIR']) expect(vars, k).not.toHaveProperty(k);
  });

  it('HOME: vắng hoặc cùng thư mục home (mọi cách viết) → thư mục home; trỏ chỗ khác → biến lạ (lệnh dùng nó bị chặn)', () => {
    for (const HOME of [undefined, '', home, '/c/Users/dev', 'c:/users/DEV/']) expect(shellVars({ HOME }, home)['HOME'], String(HOME)).toBe(home);
    for (const HOME of ['D:\\home', '/d/Users/dev', 'C:\\Users']) expect(shellVars({ HOME }, home), HOME).not.toHaveProperty('HOME');
    expect(shellVars(process.env, os.homedir())['HOME'] ?? os.homedir()).toBe(os.homedir());
  });
});
