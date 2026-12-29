// T-06-06: env sạch cho process agent (02 §5 allowlist, AC-06-06) và provider thứ ba chỉ bằng một dòng `register`
// (AC-06-10) — đi qua registry thật của engine-host (`createProviders`).
import type { AgentEvent, AgentRunInput } from '@aidev/contracts';
import type { ClaudeQueryFn } from '@aidev/provider-claude';
import { createFakeProvider } from '@aidev/provider-fake';
import { describe, expect, it } from 'vitest';
import { createProviders, echoScript } from '../src/providers.ts';

/** Giá trị giả dựng lúc chạy (không để chuỗi giống secret trong mã nguồn). */
const fakeSecret = (...parts: string[]) => parts.join('_');

/** Env của "app": có secret của app (GH_TOKEN, khoá decision, token khác) lẫn biến hệ thống được phép. */
const APP_ENV: Record<string, string> = {
  PATH: 'C:\\Windows\\system32',
  USERPROFILE: 'C:\\Users\\dev',
  SystemRoot: 'C:\\Windows',
  LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
  GH_TOKEN: fakeSecret('ghp', 'x1'),
  GITHUB_TOKEN: fakeSecret('ghs', 'x2'),
  TYPESAFE_API_KEY: fakeSecret('ts', 'x3'),
  OPENAI_API_KEY: fakeSecret('sk', 'x4'),
  AWS_SECRET_ACCESS_KEY: fakeSecret('aws', 'x5'),
  NoDefaultCurrentDirectoryInExePath: '0',
};

const RUN_BASE = { prompt: 'xin chào', cwd: 'C:\\repo', model: 'claude-sonnet', profile: 'none', persistSession: false, limits: { maxTurns: 3, timeoutMin: 1 } };

function runInput(): AgentRunInput {
  return { ...RUN_BASE, signal: new AbortController().signal } as unknown as AgentRunInput;
}

async function drain(it: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('engine-host — env của process agent và provider thứ ba (T-06-06)', () => {
  it('AC-06-06: env truyền cho process Claude không có GH_TOKEN / token / khoá decision dù app có; giữ biến hệ thống, ép biến an toàn', async () => {
    const seen: Record<string, string | undefined>[] = [];
    const query: ClaudeQueryFn = ({ options }) => {
      seen.push({ ...(options?.env ?? {}) });
      return Object.assign((async function* () {})(), { close: () => {} });
    };
    const registry = await createProviders({ e2e: false, resourcesPath: '', isPackaged: false, claude: { query, env: APP_ENV } });
    await drain(registry.get('claude')?.run(runInput()) ?? (async function* () {})());
    expect(seen).toHaveLength(1);
    const env = seen[0] ?? {};
    for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'TYPESAFE_API_KEY', 'OPENAI_API_KEY', 'AWS_SECRET_ACCESS_KEY']) expect(env, k).not.toHaveProperty(k);
    expect(env).toMatchObject({ PATH: APP_ENV['PATH'], USERPROFILE: APP_ENV['USERPROFILE'], SystemRoot: APP_ENV['SystemRoot'], LOCALAPPDATA: APP_ENV['LOCALAPPDATA'] });
    expect(env['NoDefaultCurrentDirectoryInExePath']).toBe('1');
    expect(env['GIT_TERMINAL_PROMPT']).toBe('0');
    expect(Object.values(env).join('\n')).not.toMatch(/ghp_|ghs_|ts_x3|sk_x4|aws_x5/);
  });

  it('AC-06-10: provider thứ ba chỉ cần một dòng register → có trong manifests, gán được cho vai trò hợp lệ, chạy được một lượt', async () => {
    const registry = await createProviders({ e2e: false, resourcesPath: '', isPackaged: false });
    registry.register(createFakeProvider({ id: 'third', script: echoScript }));
    expect(registry.manifests().map((m) => m.id)).toEqual(['claude', 'codex', 'third']);
    await expect(registry.assign('assistant', { provider: 'third', model: 'fake-large' })).resolves.toMatchObject({ provider: { id: 'third' } });
    await expect(registry.check('assistant', { provider: 'third', model: 'khong-co' })).resolves.toMatchObject({ ok: false, reason: 'model_not_found' });
    const events = await drain(registry.get('third')?.run(runInput()) ?? (async function* () {})());
    expect(events.at(-1)).toMatchObject({ type: 'done', finalText: 'fake: xin chào' });
  });
});
