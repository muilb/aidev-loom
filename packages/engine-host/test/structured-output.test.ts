// F06 R7 × 02 §7.3: bước có `output_schema` chạy trọn qua lõi và hook PreToolUse của provider-claude (query giả, không gọi mạng).
// Claude Code trả structured output qua tool nội bộ `StructuredOutput`; hook chặn tool đó là mất kết quả (S9).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { type ClaudeProviderOptions, createClaudeProvider } from '@aidev/provider-claude';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

type QueryFn = NonNullable<ClaudeProviderOptions['query']>;
type Options = NonNullable<Parameters<QueryFn>[0]['options']>;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });

/** Claude Code giả: gọi `StructuredOutput` và `Bash` qua hook của provider; hook chặn `StructuredOutput` → không có `structured_output`. */
function fakeClaude(seen: Record<string, string>[]): QueryFn {
  const ask = async (options: Options | undefined, tool_name: string): Promise<string> => {
    for (const m of options?.hooks?.PreToolUse ?? []) {
      for (const hook of m.hooks) {
        const out = await hook(
          { hook_event_name: 'PreToolUse', tool_name, tool_input: { ok: true }, tool_use_id: tool_name, session_id: 's', transcript_path: '', cwd: '' } as never,
          tool_name, { signal: new AbortController().signal },
        );
        const h = (out as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }).hookSpecificOutput;
        if (h?.permissionDecision === 'deny') return h.permissionDecisionReason ?? 'deny';
      }
    }
    return 'pass';
  };
  return ({ options }) => {
    const stream = async function* () {
      const r = { StructuredOutput: await ask(options, 'StructuredOutput'), Bash: await ask(options, 'Bash') };
      seen.push(r);
      yield {
        type: 'result', subtype: 'success', is_error: false, result: 'xong', session_id: 'sdk', uuid: 'u', errors: [],
        usage: { input_tokens: 1, output_tokens: 1 }, ...(options?.outputFormat && r.StructuredOutput === 'pass' ? { structured_output: { ok: true } } : {}),
      } as never;
    };
    return { [Symbol.asyncIterator]: () => stream(), close: () => {}, interrupt: () => Promise.resolve(undefined) } as unknown as ReturnType<QueryFn>;
  };
}

/** Guard cấp app (persistent): deny tool có tên `tool`. */
function guardScript(tool: string): string {
  const file = path.join(tempHome('guard '), 'g.cjs');
  fs.writeFileSync(file, `require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const q = JSON.parse(l);
  process.stdout.write(JSON.stringify({ id: q.id, decision: q.tool === ${JSON.stringify(tool)} ? 'deny' : 'allow', reason: 'guard chặn' }) + '\\n');
});`);
  return file;
}

async function run(o: { schema: boolean; project: boolean; profile?: string; guard?: string }) {
  const seen: Record<string, string>[] = [];
  const home = tempHome();
  const wfDir = tempHome('aidev wf ');
  const profile = o.profile ?? 'read-only';
  fs.writeFileSync(path.join(wfDir, 'wso.yaml'), JSON.stringify({
    schema: 'aidev/workflow@1', id: 'wso', title: 'wso', workspace: profile === 'workspace-write' ? 'worktree' : 'none', input: { request: 'required' },
    steps: [{ id: 'a', uses: 'agent', with: { role: 'implementer', profile, prompt: 'x', ...(o.schema ? { output_schema: SCHEMA } : {}) } }],
  }));
  const g = defaultEngineGit(home, () => {});
  if (!g) throw new Error('không có git');
  const providers = createProviderRegistry();
  providers.register(createClaudeProvider({ query: fakeClaude(seen), env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: 'x' }, homeDir: home }));
  const keyring: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
  const engine = startEngine({ aidevHome: home, keyring, dbFile: ':memory:', providers, git: { ...g, gh: null }, workflowsDir: wfDir, hiddenWorkflows: [], onError: () => {} });
  engines.push(engine);
  let seq = 0;
  const call = async <T>(name: string, input: unknown): Promise<T> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'command', name, input } as never)) as { ok: boolean; output?: T; error?: unknown };
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as T;
  };
  await call('settings.update', {
    agents: { roles: { implementer: { chain: [{ provider: 'claude', model: 'haiku' }] } } },
    ...(o.guard ? { security: { guards: [{ name: 'app-guard', run: [process.execPath, guardScript(o.guard)], mode: 'persistent', timeout: 5, enabled: true }] } } : {}),
  });
  let projectId: string | undefined;
  if (o.project) {
    const repo = tempHome('aidev repo ');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 'Dev');
    git(repo, 'config', 'user.email', 'dev@example.invalid');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'x');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'x');
    const r = await call<{ project: { id: string }; trust: { configSha: string; commandsHash: string } }>('project.register', { path: repo });
    projectId = r.project.id;
    await call('project.trust', { projectId, configSha: r.trust.configSha, commandsHash: r.trust.commandsHash });
  }
  const { session } = await call<{ session: { id: string } }>('session.create', { workflowId: 'wso', request: 'x', ...(projectId ? { projectId } : {}) });
  const db = engine.services.db;
  await expect.poll(() => db.prepare('SELECT state AS s FROM sessions WHERE id = ?').get<{ s: string }>(session.id)?.s, { timeout: 30_000 }).toMatch(/succeeded|failed/);
  const step = db.prepare('SELECT state, reason, output_json AS o FROM step_runs WHERE session_id = ?').get<{ state: string; reason: string | null; o: string | null }>(session.id);
  return { seen, step: { state: step?.state, reason: step?.reason, structured: (JSON.parse(step?.o ?? '{}') as { structured?: unknown }).structured } };
}

describe('engine-host — bước có output_schema với Claude (F06 R7, 02 §7.3)', () => {
  it.each<[string, Omit<Parameters<typeof run>[0], 'schema'>]>([
    ['project, read-only', { project: true }], ['project, workspace-write', { project: true, profile: 'workspace-write' }], ['không project (profile none)', { project: false }],
    ['project, guard script cho qua', { project: true, guard: 'Khac' }],
  ])('%s: StructuredOutput qua được, bước có structured output', async (_n, o) => {
    const r = await run({ schema: true, ...o });
    expect(r.seen).toEqual([{ StructuredOutput: 'pass', Bash: expect.not.stringMatching(/^pass$/) }]);
    if (o.profile === 'workspace-write') expect(r.step.reason).toBe('no_changes'); // agent giả không sửa file; output đã hợp lệ
    else expect(r.step).toEqual({ state: 'passed', reason: null, structured: { ok: true } });
  }, 60_000);

  it.each([['project', true], ['không project', false]])('%s, bước không có output_schema: StructuredOutput vẫn bị chặn', async (_n, project) => {
    expect((await run({ schema: false, project })).seen).toEqual([{ StructuredOutput: expect.stringContaining('không thuộc profile'), Bash: expect.any(String) }]);
  }, 60_000);

  it('guard script của người dùng vẫn được hỏi và chặn được StructuredOutput', async () => {
    const r = await run({ schema: true, project: true, guard: 'StructuredOutput' });
    expect(r.seen[0]?.StructuredOutput).toContain('guard chặn');
    expect(r.step).toMatchObject({ state: 'failed', reason: 'output_invalid' });
  }, 60_000);
});
