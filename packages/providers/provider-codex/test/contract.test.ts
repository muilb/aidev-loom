// provider-codex qua provider-testkit ở chế độ REPLAY (offline): fixture ghi từ lượt thật (codex-cli 0.174.0,
// gpt-6-luna, test/fixtures/*.jsonl) + vài event tổng hợp cho nhánh lỗi khó gây ra bằng tài khoản thật.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ThreadEvent } from '@openai/codex-sdk';
import type { AgentRunInput, ProviderToolProfile } from '@aidev/contracts';
import { providerContract, runTurn, totalUsage, type ContractHarness, type ProfileEffect } from '@aidev/provider-testkit';
import { codexAuthStatus, codexFamily, codexModels, codexUsage, codexAccountMark, createCodexProvider, toModelInfo, type CodexProviderOptions } from '../src/index.ts';
import { loadFixture, replayCodex } from './replay-codex.ts';

const CWD = path.resolve('replay-cwd');
const SECRET = ['sk', 'proj', 'Z'.repeat(40)].join('-');
const CATALOG = [
  { slug: 'gpt-6-luna', visibility: 'list', supported_in_api: true, context_window: 272_000, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'xhigh' }] },
  { slug: 'codex-auto-review', visibility: 'hide', supported_in_api: true },
];

function codex(events: ThreadEvent[], ro: Parameters<typeof replayCodex>[1] = {}, extra: Partial<CodexProviderOptions> = {}) {
  const spy = replayCodex(events, ro);
  return { spy, provider: createCodexProvider({ codex: spy.factory, env: { PATH: 'x' }, homeDir: CWD, catalog: () => Promise.resolve(CATALOG), ...extra }) };
}

const ev = (e: Record<string, unknown>) => e as unknown as ThreadEvent;
const started = ev({ type: 'thread.started', thread_id: 't-syn' });
const failed = (message: string) => ev({ type: 'turn.failed', error: { message } });

async function profileEffect(p: ProviderToolProfile): Promise<ProfileEffect> {
  const { spy, provider } = codex(loadFixture('basic', CWD));
  const { events } = await runTurn(provider, harness.input({ profile: p }));
  if (events.at(-1)?.type === 'error') return 'unsupported';
  const t = spy.threadOptions();
  const cfg = spy.clientOptions()?.config ?? {};
  expect(t).toMatchObject({ sandboxMode: 'read-only', approvalPolicy: 'never', networkAccessEnabled: false, webSearchMode: 'disabled' });
  expect(cfg).toMatchObject({ sandbox_mode: 'read-only', approval_policy: 'never' });
  // Codex vẫn có shell, nhưng chạy trong sandbox read-only của OS: không ghi, không mạng (02 §7.1 "Codex: sandboxMode").
  return { tools: ['shell(sandbox read-only)'], write: t?.sandboxMode !== 'read-only', shell: false, network: t?.networkAccessEnabled !== false || t.webSearchMode !== 'disabled' };
}

const harness: ContractHarness = {
  label: 'codex (replay)',
  input: (over: Partial<Omit<AgentRunInput, 'signal'>> = {}) => ({
    cwd: CWD,
    prompt: 'hi',
    model: 'gpt-6-luna',
    profile: 'read-only',
    limits: { maxTurns: 4, timeoutMin: 1 },
    ...over,
  }),
  basic: () => ({
    // Lượt thật: agent thử ghi file bằng PowerShell, sandbox read-only từ chối (Access denied).
    provider: codex(loadFixture('write-probe', CWD)).provider,
    expectUsage: { input: 20707, output: 137, cacheRead: 10209, cacheWrite: 10492 },
    expectText: /could not create/,
  }),
  // Lượt 1 (thread mới) rồi lượt 2 resume cùng thread — fixture thật, S9: `turn.completed.usage` cộng dồn cả thread.
  // Lượt 2 = 20442 − 10210 input, 25 − 12 output, 10207 − 0 cacheRead, 10229 − 10207 cacheWrite.
  resume: () => ({
    first: { provider: codex(loadFixture('dev-instructions', CWD)).provider },
    second: { provider: codex(loadFixture('resume', CWD)).provider, input: { resumeSessionId: '01a258f3-6973-7882-be91-40f37b9a39ca' } },
    expectSecond: { input: 10232, output: 13, cacheRead: 10207, cacheWrite: 22 },
    expectSecondCostUsd: undefined, // Codex không báo chi phí (AC-06-24)
  }),
  images: () => {
    const { spy, provider } = codex(loadFixture('basic', CWD));
    // CLI đọc file lúc lượt chạy; bản phát lại đọc ngay trong bộ sự kiện của lượt nên file còn đó.
    const read: { bytes: Uint8Array }[] = [];
    const run: typeof provider.run = (input) => {
      const it = provider.run(input);
      return (async function* () {
        for await (const e of it) {
          const sent = spy.lastInput();
          if (read.length === 0 && Array.isArray(sent)) for (const b of sent) if (b.type === 'local_image') read.push({ bytes: fs.readFileSync(b.path) });
          yield e;
        }
      })();
    };
    return { provider: { ...provider, run }, sent: () => (spy.lastInput() === undefined ? null : read) };
  },
  dies: () => {
    // Cùng một câu và mã thoát ở hai bên: chỉ tin đầu của lượt phân biệt được.
    const died = new Error('Codex Exec exited with code 1: ');
    return {
      before: [{ provider: codex([], { throwOnStart: died }).provider }, { provider: codex([], { throwAfter: died }).provider }, { provider: codex([]).provider }],
      after: [{ provider: codex([started], { throwAfter: died }).provider }, { provider: codex([started]).provider }],
    };
  },
  hanging: () => {
    const { spy, provider } = codex(loadFixture('abort', CWD), { hang: true });
    return { provider, released: spy.released };
  },
  errors: () => [
    { label: 'model không tồn tại (fixture thật)', provider: codex(loadFixture('model-error', CWD)).provider, code: 'model_unavailable' },
    { label: 'CODEX_HOME trống → 401 (fixture thật)', provider: codex(loadFixture('auth-error', CWD)).provider, code: 'auth' },
    { label: 'turn.failed 429', provider: codex([started, failed('unexpected status 429 Too Many Requests')]).provider, code: 'rate_limited' },
    { label: 'lỗi đăng nhập có nhắc chữ quota', provider: codex([started, failed('unexpected status 401 Unauthorized: could not load account quota')]).provider, code: 'auth' },
    { label: 'turn.failed hết hạn mức', provider: codex([started, failed("You've hit your usage limit.")]).provider, code: 'quota' },
    {
      label: 'stream error rồi process chết',
      provider: codex([started, ev({ type: 'error', message: 'stream disconnected before completion' })], { throwAfter: new Error('Codex Exec exited with code 1: ') }).provider,
      code: 'transient',
    },
    {
      label: 'process chết, stderr có secret',
      provider: codex([], { throwOnStart: new Error(`Codex Exec exited with code 1: OPENAI_API_KEY=${SECRET}`) }).provider,
      code: 'internal',
      secret: SECRET,
    },
    {
      label: 'outputSchema mà trả không phải JSON',
      provider: codex([started, ev({ type: 'item.completed', item: { id: 'i', type: 'agent_message', text: 'not json' } }), ev({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })]).provider,
      code: 'schema',
      input: { outputSchema: { type: 'object' } },
    },
    // Dữ liệu giả theo hình dạng lỗi đã đo (S3): câu lỗi chép tên trường 'quota' của schema, không được hiểu là hết hạn mức.
    { label: 'AC-07-19: schema bị từ chối (400)', provider: codex(loadFixture('schema-rejected', CWD)).provider, code: 'internal', input: { outputSchema: { type: 'object' } } },
    {
      label: 'AC-07-19: schema bị từ chối, process thoát trước turn.failed',
      provider: codex(loadFixture('schema-rejected', CWD).slice(0, 3), { throwAfter: new Error('Codex Exec exited with code 1: ') }).provider,
      code: 'internal',
      input: { outputSchema: { type: 'object' } },
    },
    {
      label: 'F07 R3: mất kết nối giữa lượt có schema',
      provider: codex([started, failed('stream disconnected before completion')]).provider,
      code: 'transient',
      input: { outputSchema: { type: 'object' } },
    },
    { label: 'profile workspace-write không hỗ trợ', provider: codex([]).provider, code: 'internal', input: { profile: 'workspace-write' } },
    { label: 'hết stream mà không có turn.completed', provider: codex([started]).provider, code: 'internal' },
  ],
  // AC-06-36: thông điệp ghi từ codex CLI thật 0.174 khi resume thread id không tồn tại (Codex không có mã lỗi có cấu trúc).
  sessionNotFound: () => {
    const id = '019a0000-0000-7000-8000-00000000dead';
    const exit = (tail: string) => new Error(`Codex Exec exited with code 1: Reading prompt from stdin...\n${tail}`);
    const onStart = (e: Error) => codex([], { throwOnStart: e }).provider;
    return {
      missing: { provider: onStart(exit(`Error: thread/resume: thread/resume failed: no rollout found for thread id ${id} (code -32600)`)), input: { resumeSessionId: id } },
      others: [
        { label: 'mạng', provider: onStart(exit('Error: stream disconnected before completion: error sending request')), input: { resumeSessionId: id } },
        { label: 'HTTP 500', provider: codex([started, failed('unexpected status 500 Internal Server Error')]).provider, input: { resumeSessionId: id } },
        { label: 'thông điệp lạ', provider: onStart(exit('Error: thread not found')), input: { resumeSessionId: id } },
        {
          label: 'no rollout của thread id khác',
          provider: onStart(exit('Error: thread/resume: thread/resume failed: no rollout found for thread id 019a-other (code -32600)')),
          input: { resumeSessionId: id },
        },
      ],
    };
  },
  profile: profileEffect,
  structured: () => ({
    provider: codex(loadFixture('structured', CWD)).provider,
    schema: { type: 'object', properties: { answer: { type: 'integer' } } },
    check: (s) => expect(s).toEqual({ answer: 4 }),
  }),
};

describe('provider-codex — contract (replay fixture)', () => {
  for (const c of providerContract(harness)) it(c.name, c.run, c.timeoutMs);
});

describe('provider-codex — riêng', () => {
  it('option: model, effort, systemAppend → developer_instructions, resume, outputSchema, env allowlist', async () => {
    const { spy, provider } = codex(loadFixture('resume', CWD), {}, { env: { PATH: 'p', ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', GH_TOKEN: 'g' }, config: { sandbox_mode: 'danger-full-access' } });
    const { events } = await runTurn(provider, harness.input({ effort: 'low', systemAppend: 'S', resumeSessionId: '01a258f3-6973-7882-be91-40f37b9a39ca' }));
    expect(spy.resumedId()).toBe('01a258f3-6973-7882-be91-40f37b9a39ca');
    expect(spy.threadOptions()).toMatchObject({ model: 'gpt-6-luna', modelReasoningEffort: 'low', workingDirectory: CWD, skipGitRepoCheck: true });
    // config của người gọi không ghi đè được sandbox (lớp 2).
    expect(spy.clientOptions()).toMatchObject({ env: { PATH: 'p', OPENAI_API_KEY: 'o' }, config: { sandbox_mode: 'read-only', developer_instructions: 'S' } });
    expect(spy.clientOptions()?.env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(events.at(-1)).toMatchObject({ type: 'done', sdkSessionId: '01a258f3-6973-7882-be91-40f37b9a39ca' });
  });

  it('AC-06-40: Codex không gọi onPartialText; dãy event y như khi không truyền', async () => {
    const partials: unknown[] = [];
    const listened = await runTurn(codex(loadFixture('resume', CWD)).provider, harness.input({ onPartialText: (p) => partials.push(p) }));
    const plain = await runTurn(codex(loadFixture('resume', CWD)).provider, harness.input());
    expect(listened.events.some((e) => e.type === 'text')).toBe(true);
    expect([partials, listened.events]).toEqual([[], plain.events]);
  });

  it('AC-06-27: mã phiên phát ngay khi hãng mở phiên, lượt lỗi cũng đã có; hãng chưa mở phiên thì không phát', async () => {
    const opened = async (events: ThreadEvent[]) => (await runTurn(codex(events).provider, harness.input())).events.flatMap((e) => (e.type === 'provider_session' ? [e.sdkSessionId] : []));
    expect(await opened([started, started, failed('boom')])).toEqual(['t-syn']);
    expect(await opened([failed('boom')])).toEqual([]);
  });

  it('F07 R3b, AC-07-19: phiên đã mở nhưng API từ chối schema → vẫn là lỗi cấu hình, không báo `died`', async () => {
    const died = codex([started], { throwAfter: new Error('Codex Exec exited with code 1: 400 invalid_json_schema') });
    const ends = [died, codex(loadFixture('schema-rejected', CWD))].map(async (c) => (await runTurn(c.provider, harness.input({ outputSchema: { type: 'object' } }))).events.at(-1));
    for (const end of await Promise.all(ends)) {
      expect(end).toMatchObject({ type: 'error', code: 'internal' });
      expect(end).not.toHaveProperty('died');
    }
  });

  it('usage: turn.completed → đúng một session_total (cộng dồn thread); lượt lỗi → call bằng 0 (02 §5)', async () => {
    const ok = await runTurn(codex(loadFixture('resume', CWD)).provider, harness.input({ resumeSessionId: 'x' }));
    expect(ok.events.filter((e) => e.type === 'usage')).toEqual([{ type: 'usage', scope: 'session_total', input: 20442, output: 25, cacheRead: 10207, cacheWrite: 10229 }]);
    const bad = await runTurn(codex([started, failed('boom')]).provider, harness.input());
    expect(bad.events.filter((e) => e.type === 'usage')).toEqual([{ type: 'usage', scope: 'call', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }]);
    expect(totalUsage(bad.events)).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it('AC-07-06: reviewer có schema cố ghi file → sandbox chỉ đọc, lệnh ghi thất bại, sửa file bị chặn', async () => {
    const review = { profile: 'read-only' as const, outputSchema: { type: 'object' } };
    const shell = codex(loadFixture('write-probe', CWD));
    const byShell = await runTurn(shell.provider, harness.input(review));
    expect(shell.spy.threadOptions()).toMatchObject({ sandboxMode: 'read-only', approvalPolicy: 'never' });
    expect(shell.spy.clientOptions()?.config).toMatchObject({ sandbox_mode: 'read-only', approval_policy: 'never' });
    expect(byShell.events.filter((e) => e.type === 'tool_result')).toEqual([expect.objectContaining({ ok: false })]);
    const patch = (type: string, status: string) => ev({ type, item: { id: 'p', type: 'file_change', changes: [{ path: 'a.ts', kind: 'update' }], status } });
    const done = [ev({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: '{}' } }), ev({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })];
    const byPatch = await runTurn(codex([started, patch('item.completed', 'failed'), ...done]).provider, harness.input(review));
    expect(byPatch.events.filter((e) => e.type.startsWith('tool_'))).toEqual([
      { type: 'tool_call', id: 'p', name: 'apply_patch', input: { changes: [{ path: 'a.ts', kind: 'update' }] } },
      { type: 'tool_blocked', id: 'p', name: 'apply_patch', rule: 'profile', reason: 'codex: chỉ đọc, không sửa được file' },
    ]);
    expect(byPatch.events.at(-1)).toMatchObject({ type: 'done', structured: {} });
  });

  it('profile none: read-only trong thư mục trống riêng, xoá sau lượt (02 §7.1)', async () => {
    const { spy, provider } = codex(loadFixture('basic', CWD));
    await runTurn(provider, harness.input({ profile: 'none' }));
    const dir = spy.threadOptions()?.workingDirectory ?? '';
    expect(dir).not.toBe(CWD);
    expect(path.basename(dir)).toMatch(/^aidev-codex-none-/);
    expect(fs.existsSync(dir)).toBe(false);
    expect(spy.threadOptions()).toMatchObject({ sandboxMode: 'read-only' });
  });

  it('nén context (thật, model_auto_compact_token_limit thấp): stream SDK KHÔNG có event nén', async () => {
    const fx = loadFixture('compact', CWD);
    expect(new Set(fx.map((e) => e.type))).toEqual(new Set(['thread.started', 'turn.started', 'item.started', 'item.completed', 'turn.completed']));
    const { events } = await runTurn(codex(fx).provider, harness.input());
    expect(events.filter((e) => e.type === 'tool_call').length).toBeGreaterThanOrEqual(3);
    expect(events.at(-1)).toMatchObject({ type: 'done', finalText: 'DONE' });
  });

  it('listModels: từ catalog (`codex debug models`), bỏ model ẩn; lỗi → danh sách tĩnh', async () => {
    const models = await codex([]).provider.listModels();
    expect(models).toEqual([
      { id: 'gpt-6-luna', alias: 'default', family: 'gpt-luna', capabilities: { structuredOutput: true, effort: ['low'], contextTokens: 272_000 }, costTier: 'low' },
    ]);
    const broken = createCodexProvider({ catalog: () => Promise.reject(new Error('x')) });
    expect((await broken.listModels()).length).toBeGreaterThan(0);
    expect(codexFamily('gpt-6.2-sol')).toBe('gpt-sol');
    expect(toModelInfo({ slug: 'x', supported_in_api: false })).toBeUndefined();
    // F18 R11: catalog không ghi loại đầu vào → để trống (chưa biết, vẫn cho gửi).
    const image = (input_modalities?: string[]) => toModelInfo({ slug: 'x', ...(input_modalities ? { input_modalities } : {}) })?.capabilities.image;
    expect([image(['text', 'image']), image(['text']), image()]).toEqual([true, false, undefined]);
  });

  it('01 §3.3: model mặc định của Codex có alias `default`: priority nhỏ nhất trong các model hiện, không có priority thì mục đầu; đúng một model', async () => {
    const aliases = (...l: Parameters<typeof codexModels>[0][number][]) => codexModels(l).map((m) => [m.id, m.alias]);
    expect(aliases({ slug: 'an', visibility: 'hide', priority: 0 }, { slug: 'b', priority: 2 }, { slug: 'a', priority: 1 }, { slug: 'c' })).toEqual([['b', undefined], ['a', 'default'], ['c', undefined]]);
    expect(aliases({ slug: 'a' }, { slug: 'b' })).toEqual([['a', 'default'], ['b', undefined]]);
    expect(aliases()).toEqual([]);
    const broken = createCodexProvider({ catalog: () => Promise.reject(new Error('x')) });
    expect((await broken.listModels()).filter((m) => m.alias === 'default')).toHaveLength(1);
  });

  it('T-16-62: dấu tài khoản đổi khi đăng nhập, đổi khoá, đăng xuất; không chứa giá trị khoá; readModels lỗi thì ném', async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex home '));
    const login = path.join(homeDir, '.codex', 'auth.json');
    const mark = (env: Record<string, string> = {}) => codexAccountMark(env, homeDir);
    expect(mark()).toBeNull();
    fs.mkdirSync(path.dirname(login));
    fs.writeFileSync(login, '{}');
    const first = mark();
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(mark()).toBe(first);
    fs.writeFileSync(login, '{"khac":1}');
    expect(mark()).not.toBe(first);
    expect(mark({ OPENAI_API_KEY: 'mot' })).not.toBe(mark({ OPENAI_API_KEY: 'hai' }));
    expect(mark({ OPENAI_API_KEY: 'mot' })).not.toContain('mot');
    // Dấu lấy từ file đăng nhập có thể tự đổi; dấu lấy từ khoá thì không.
    const drifts = (env: Record<string, string>) => createCodexProvider({ env, homeDir }).accountMarkCanDrift;
    expect([drifts({}), drifts({ OPENAI_API_KEY: 'mot' })]).toEqual([true, false]);
    fs.rmSync(login);
    expect(mark()).toBeNull();
    const empty = createCodexProvider({ env: {}, homeDir, catalog: () => Promise.resolve([]) });
    await expect(empty.readModels?.()).rejects.toThrow();
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  it('listModels: đăng nhập sau khi mở app → đọc lại catalog; không đổi trạng thái → dùng cache', async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex home '));
    let reads = 0;
    const provider = createCodexProvider({ env: {}, homeDir, catalog: () => Promise.resolve([{ slug: ++reads === 1 ? 'di-kem' : 'tai-khoan' }]) });
    const ids = async () => (await provider.listModels()).map((m) => m.id);
    expect([await ids(), await ids()]).toEqual([['di-kem'], ['di-kem']]);
    fs.mkdirSync(path.join(homeDir, '.codex'));
    fs.writeFileSync(path.join(homeDir, '.codex', 'auth.json'), '{}');
    expect([await ids(), await ids(), reads]).toEqual([['tai-khoan'], ['tai-khoan'], 2]);
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  it('AC-06-24 (T-06-53): cache_write_input_tokens = token GHI cache, nằm trong input, tách khỏi cache đọc', () => {
    // codex-rs 0.174: lấy nguyên `usage.input_tokens_details.cache_write_tokens` của Responses API; TUI tính
    // "input khác" = input − cached − cache_write. Lượt cache nguội ghi gần hết input vào cache (Ra Soat, lượt 2 và 4).
    const u = (input: number, cached: number, write: number) => codexUsage({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: write, output_tokens: 8 });
    expect(u(12_285, 0, 12_282)).toEqual({ input: 12_285, output: 8, cacheRead: 0, cacheWrite: 12_282 });
    expect(u(15_953, 0, 15_950)).toMatchObject({ cacheRead: 0, cacheWrite: 15_950 });
    expect(u(100, 40, 60)).toMatchObject({ cacheRead: 40, cacheWrite: 60 }); // ca mẫu trong test của codex-api
    expect(u(100, 40, 90)).toMatchObject({ cacheRead: 40, cacheWrite: 60 }); // báo vượt → chặn ở input − cacheRead
    expect(codexUsage({ input_tokens: 10, cached_input_tokens: 2 })).toMatchObject({ cacheWrite: 0 }); // CLI cũ không có trường
  });

  it('AC-12-41: authStatus env key, CODEX_HOME/auth.json (chỉ kiểm tồn tại), thiếu — không có câu chữ cứng', () => {
    expect(codexAuthStatus({ OPENAI_API_KEY: 'x' }, CWD)).toEqual({ state: 'ok', method: 'env-key', detail: 'OPENAI_API_KEY' });
    expect(codexAuthStatus({}, path.join(CWD, 'nope'))).toEqual({ state: 'missing' });
    expect(createCodexProvider().manifest.auth).toMatchObject({ loginHintKey: 'provider.codex.loginHint', loginCommand: 'codex login' });
  });
});
