// provider-claude qua provider-testkit ở chế độ REPLAY (offline): fixture ghi từ lượt thật (test/fixtures/*.jsonl,
// AIDEV_RECORD=1) + vài message tổng hợp cho các nhánh lỗi khó gây ra bằng tài khoản thật.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModelInfo as SdkModelInfo, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { AGENT_ENV_FORCED, turnUsage, type AgentEvent, type AgentRunInput, type ProviderToolProfile } from '@aidev/contracts';
import { providerContract, runTurn, totalUsage, type ContractHarness, type ProfileEffect } from '@aidev/provider-testkit';
import { CLAUDE_DIR_ENV, claudeAuthStatus, claudeLoginDir, createClaudeProvider, type ClaudeProviderOptions } from '../src/index.ts';
import { preToolUseHook, type ClaudeOptionsContext } from '../src/options.ts';
import { CONTEXT_USAGE_TIMEOUT_MS, userContent } from '../src/provider.ts';
import { FIXTURE_DIR, loadFixture, replayQuery, type ReplayOptions } from './replay-query.ts';

const CWD = path.resolve('replay-cwd');
const SECRET = ['sk', 'ant', 'oat01', 'Q'.repeat(32)].join('-');
const MODELS = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'models.json'), 'utf8')) as SdkModelInfo[];

function claude(messages: SDKMessage[], ro: ReplayOptions = {}, extra: Partial<ClaudeProviderOptions> = {}) {
  const spy = replayQuery(messages, { models: MODELS, ...ro });
  return { spy, provider: createClaudeProvider({ query: spy.query, env: { PATH: 'x' }, homeDir: CWD, ...extra }) };
}

const msg = (m: Record<string, unknown>) => ({ session_id: 's-syn', uuid: 'u', parent_tool_use_id: null, ...m }) as unknown as SDKMessage;
const result = (over: Record<string, unknown>) =>
  msg({ type: 'result', subtype: 'success', is_error: false, result: '', usage: { input_tokens: 1, output_tokens: 1 }, errors: [], ...over });
const assistantError = (error: string, text: string) =>
  msg({ type: 'assistant', error, message: { id: 'm-err', content: [{ type: 'text', text }], usage: { input_tokens: 0, output_tokens: 0 } } });

async function profileEffect(p: ProviderToolProfile): Promise<ProfileEffect> {
  const { spy, provider } = claude(loadFixture('basic', CWD));
  await runTurn(provider, harness.input({ profile: p }));
  const o = spy.lastOptions();
  const tools = Array.isArray(o?.tools) ? o.tools : [];
  expect(o).toMatchObject({ permissionMode: 'dontAsk', permissionPrompts: 'none', settingSources: [], strictMcpConfig: true, mcpServers: {} });
  expect(tools).toEqual(o?.allowedTools);
  return {
    tools,
    write: tools.some((t) => ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(t)),
    shell: tools.some((t) => t === 'Bash' || t === 'PowerShell'),
    network: tools.some((t) => t === 'WebFetch' || t === 'WebSearch') || Object.keys(o?.mcpServers ?? {}).length > 0,
  };
}

const harness: ContractHarness = {
  label: 'claude (replay)',
  input: (over: Partial<Omit<AgentRunInput, 'signal'>> = {}) => ({
    cwd: CWD,
    prompt: 'hi',
    model: 'haiku',
    profile: 'read-only',
    limits: { maxTurns: 4, timeoutMin: 1 },
    ...over,
  }),
  basic: () => ({
    provider: claude(loadFixture('tool', CWD)).provider,
    // 2 message.id (id thứ hai lặp 2 lần — chỉ tính 1); chốt theo result.modelUsage (gồm lời gọi phụ, F06 R4).
    expectUsage: { input: 7937, output: 180, cacheRead: 6182, cacheWrite: 563 },
    expectText: /xin chao S9/,
  }),
  images: () => {
    const { spy, provider } = claude(loadFixture('basic', CWD));
    return {
      provider,
      sent() {
        const p = spy.lastPrompt();
        if (!Array.isArray(p)) return null;
        const blocks = p.flatMap((m) => (typeof m.message.content === 'string' ? [] : m.message.content));
        return blocks.flatMap((b) => (b.type === 'image' && b.source.type === 'base64' ? [{ mediaType: b.source.media_type, bytes: Buffer.from(b.source.data, 'base64') }] : []));
      },
    };
  },
  dies: () => {
    const [init, said] = loadFixture('basic', CWD);
    if (init?.type !== 'system' || !said) throw new Error('fixture đổi: message đầu không phải init');
    // Cùng một câu và mã thoát ở hai bên: chỉ tin đầu của lượt phân biệt được.
    const died = { throwAfter: new Error('Claude Code process exited with code 1') };
    return {
      before: [{ provider: claude([], died).provider }, { provider: claude([]).provider }],
      after: [{ provider: claude([init, said], died).provider }, { provider: claude([init, said]).provider }],
    };
  },
  hanging: () => {
    const { spy, provider } = claude(loadFixture('abort', CWD), { hang: true });
    return { provider, released: spy.released };
  },
  errors: () => {
    const now = Date.now();
    return [
      { label: 'model không tồn tại (fixture thật)', provider: claude(loadFixture('model-error', CWD)).provider, code: 'model_unavailable' },
      {
        label: 'outputSchema mà không có structured_output (fixture thật)',
        provider: claude(loadFixture('structured-missing', CWD)).provider,
        code: 'schema',
        input: { outputSchema: { type: 'object' } },
      },
      {
        label: 'assistant.error authentication_failed',
        provider: claude([assistantError('authentication_failed', 'Invalid API key'), result({ is_error: true, result: 'Invalid API key' })]).provider,
        code: 'auth',
      },
      {
        label: 'rate_limit_event rejected, reset sau 60 s',
        provider: claude([
          msg({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(now / 1000) + 60, rateLimitType: 'five_hour' } }),
          result({ subtype: 'error_during_execution', is_error: true, errors: ['limit'] }),
        ]).provider,
        code: 'rate_limited',
        expectRetryAfter: true,
      },
      {
        label: 'rate_limit_event rejected, reset sau 3 giờ → quota',
        provider: claude([
          msg({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(now / 1000) + 3 * 3600 } }),
          result({ is_error: true, result: "You've hit your limit" }),
        ]).provider,
        code: 'quota',
      },
      {
        label: 'api_retry overloaded rồi process chết',
        provider: claude([msg({ type: 'system', subtype: 'api_retry', attempt: 10, max_retries: 10, retry_delay_ms: 0, error_status: 529, error: 'overloaded' })], {
          throwAfter: new Error('Claude Code process exited with code 1'),
        }).provider,
        code: 'transient',
      },
      {
        label: 'process chết, stderr có secret',
        provider: claude([], { throwAfter: new Error(`spawn failed: ANTHROPIC_API_KEY=${SECRET}`) }).provider,
        code: 'internal',
        secret: SECRET,
      },
      { label: 'error_max_structured_output_retries', provider: claude([result({ subtype: 'error_max_structured_output_retries', is_error: true })]).provider, code: 'schema' },
      { label: 'stream hết mà không có result', provider: claude([]).provider, code: 'internal' },
    ];
  },
  // AC-06-36: fixture thật (CLI 2026-12, resume id không tồn tại) → result error_during_execution +
  // startup_failure_reason `resume_target_not_found`. Lỗi khác lúc resume, kể cả văn bản "No conversation found" mà không
  // có tín hiệu đó, không bao giờ là session_not_found.
  sessionNotFound: () => {
    const resume = { resumeSessionId: '5e55105e-0000-4000-8000-00000000dead' };
    const fail = (over: Record<string, unknown>) => result({ subtype: 'error_during_execution', is_error: true, num_turns: 0, ...over });
    return {
      missing: { provider: claude(loadFixture('resume-missing', CWD), { throwAfter: new Error('Claude Code returned an error result') }).provider, input: resume },
      others: [
        { label: 'mạng', provider: claude([], { throwAfter: new Error('fetch failed: ECONNRESET') }).provider, input: resume },
        { label: 'HTTP 500', provider: claude([fail({ errors: ['API Error: 500 Internal Server Error'] })]).provider, input: resume },
        { label: 'văn bản giống nhưng không có tín hiệu', provider: claude([fail({ errors: ['No conversation found with session ID: x'] })]).provider, input: resume },
        { label: 'startup lạ', provider: claude([fail({ errors: ['?'], startup_failure_reason: 'something_else' })]).provider, input: resume },
      ],
    };
  },
  profile: profileEffect,
  maxTurns: () => ({ provider: claude([result({ subtype: 'error_max_turns', is_error: true })], { throwAfter: new Error('Reached maximum number of turns (4)') }).provider }),
  guarded: () => ({ provider: claude(loadFixture('guard-blocked', CWD), { runHooks: true }).provider }),
  // AC-06-24, fixture thật (haiku, 2026-12-09): result.modelUsage CỘNG DỒN theo phiên — phần tăng của lượt 2 khớp đúng
  // result.usage của lượt 2. session_total lượt 1 = 7535/20/3224/3127, lượt 2 = 13938/24/9149/3603.
  resume: () => ({
    first: { provider: claude(loadFixture('resume-1', CWD)).provider },
    second: { provider: claude(loadFixture('resume-2', CWD)).provider, input: { resumeSessionId: '288b1e73-10fe-441e-aab4-efa91550dce2' } },
    expectSecond: { input: 6403, output: 4, cacheRead: 5925, cacheWrite: 476 },
    // total_cost_usd / modelUsage.costUSD cũng cộng dồn: 0.00094269 − 0.00078604.
    expectSecondCostUsd: 0.00094269 - 0.00078604,
  }),
  structured: () => ({
    provider: claude(loadFixture('structured', CWD)).provider,
    schema: { type: 'object', properties: { answer: { type: 'integer' } } },
    check: (s) => expect(s).toEqual({ answer: 4 }),
  }),
  // AC-06-25 (provider): `getContextUsage().totalTokens` cuối lượt → `done.contextTokens`; fixture cũ (không có
  // getContextUsage) cho kết quả như trước.
  contextUsage: () => ({
    reported: { provider: claude(loadFixture('basic', CWD), { contextUsage: 248_000 }).provider, expect: 248_000 },
    missing: { provider: claude(loadFixture('basic', CWD)).provider },
  }),
};

describe('provider-claude — contract (replay fixture)', () => {
  for (const c of providerContract(harness)) it(c.name, c.run, c.timeoutMs);
});

describe('provider-claude — riêng', () => {
  it('context cuối lượt: getContextUsage lỗi → done không có contextTokens; lượt bị huỷ → không gọi', async () => {
    const failing = await runTurn(claude(loadFixture('basic', CWD), { contextUsage: new Error('control request failed') }).provider, harness.input());
    expect(failing.events.at(-1)).toMatchObject({ type: 'done' });
    expect(failing.events.at(-1)).not.toHaveProperty('contextTokens');
    const r = await runTurn(claude(loadFixture('abort', CWD), { hang: true, contextUsage: 1 }).provider, harness.input(), { abortAfterMs: 50 });
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'aborted' });
  });

  it('F18 R15: chữ đứng trước ảnh (lệnh `/` phải mở đầu message); không có ảnh thì message như cũ', async () => {
    expect(await userContent('/thu:ma')).toEqual([{ type: 'text', text: '/thu:ma' }]);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-anh-')), 'a.png');
    try {
      fs.writeFileSync(file, 'abc');
      expect(await userContent('/thu:ma', [{ kind: 'image', path: file, mediaType: 'image/png' }])).toEqual([
        { type: 'text', text: '/thu:ma' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'YWJj' } },
      ]);
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  it('prompt gửi dạng luồng một message, giữ mở tới khi đọc xong context rồi đóng (lượt xong, lỗi, bị huỷ)', async () => {
    const ok = claude(loadFixture('basic', CWD), { contextUsage: 1_234 });
    const done = await runTurn(ok.provider, harness.input({ prompt: 'xin chào' }));
    expect(done.events.at(-1)).toMatchObject({ type: 'done', contextTokens: 1_234 });
    expect(ok.spy.lastPrompt()).toEqual([
      { type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: 'xin chào' }] }, parent_tool_use_id: null },
    ]);
    await new Promise((r) => setTimeout(r, 0));
    expect(ok.spy.inputEnded()).toBe(true);
    const failed = claude([assistantError('authentication_failed', 'x'), result({ subtype: 'error_during_execution', is_error: true, errors: ['x'] })]);
    await runTurn(failed.provider, harness.input());
    await new Promise((r) => setTimeout(r, 0));
    expect(failed.spy.inputEnded()).toBe(true);
    const aborted = claude(loadFixture('abort', CWD), { hang: true });
    await runTurn(aborted.provider, harness.input(), { abortAfterMs: 50 });
    await new Promise((r) => setTimeout(r, 0));
    expect(aborted.spy.inputEnded()).toBe(true);
  });

  it('context cuối lượt: getContextUsage không bao giờ trả lời → lượt không treo quá hạn chờ; bấm Dừng lúc chờ → done ngay', async () => {
    const never = () => claude(loadFixture('basic', CWD), { contextUsage: 'never' }).provider;
    let t0 = Date.now();
    const slow = await runTurn(never(), harness.input());
    expect(slow.events.at(-1)).toMatchObject({ type: 'done' });
    expect(slow.events.at(-1)).not.toHaveProperty('contextTokens');
    expect(Date.now() - t0).toBeLessThan(CONTEXT_USAGE_TIMEOUT_MS + 1_000);
    expect(CONTEXT_USAGE_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
    // Dừng 200 ms sau khi bắt đầu (fixture `basic` đã có result, lượt đang chờ context) → kết thúc trước hạn chờ,
    // vẫn là `done` vì lượt đã xong. Trần thời gian rộng (máy Windows chậm) nhưng vẫn dưới hạn chờ 1,5 s.
    const stopAt = 200;
    t0 = Date.now();
    const stopped = await runTurn(never(), harness.input(), { abortAfterMs: stopAt });
    expect(Date.now() - t0).toBeLessThan(CONTEXT_USAGE_TIMEOUT_MS - 300);
    expect(stopped.events.at(-1)).toMatchObject({ type: 'done' });
    expect(stopped.events.at(-1)).not.toHaveProperty('contextTokens');
  });

  it('usage: message.id lặp chỉ tính một lần, lấy usage mới nhất; không có result vẫn phát usage', async () => {
    const part = (out: number, text: string) => msg({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text }], usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: out } } });
    const { provider } = claude([part(1, 'a'), part(5, 'b'), part(9, 'c')], { hang: true });
    const r = await runTurn(provider, harness.input(), { abortAfterMs: 50 });
    // Phát dần sau mỗi message (F06 R4): tổng = bản mới nhất của id m1, không cộng đôi.
    expect(r.events.filter((e) => e.type === 'usage')).toHaveLength(3);
    expect(totalUsage(r.events)).toEqual({ input: 100, output: 9, cacheRead: 90, cacheWrite: 0 });
    expect(r.events.filter((e) => e.type === 'text').map((e) => (e.type === 'text' ? e.text : ''))).toEqual(['a', 'b', 'c']);
  });

  it('usage: call theo message.id + đúng một session_total = result.modelUsage (cộng dồn phiên); kernel trừ mốc (02 §5)', async () => {
    const { events } = await runTurn(claude(loadFixture('tool', CWD)).provider, harness.input({ resumeSessionId: 'old' }));
    const usages = events.filter((e) => e.type === 'usage');
    expect(usages.filter((u) => u.scope === 'session_total')).toHaveLength(1);
    const t = turnUsage(events, { input: 1000, output: 10, cacheRead: 500, cacheWrite: 0 });
    expect(t.calls).toEqual({ input: 6749, output: 163, cacheRead: 6182, cacheWrite: 563 });
    expect(t.nextBaseline).toMatchObject({ input: 7937, output: 180, cacheRead: 6182, cacheWrite: 563 });
    expect(t.total).toEqual({ input: 6937, output: 170, cacheRead: 5682, cacheWrite: 563 });
  });

  it('compact_boundary → compacted (F06 R16)', async () => {
    const boundary = msg({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 180_000, post_tokens: 12_000, duration_ms: 4_200 } });
    const { events } = await runTurn(claude([boundary, result({})]).provider, harness.input());
    expect(events.find((e) => e.type === 'compacted')).toEqual({ type: 'compacted', trigger: 'auto', preTokens: 180_000, postTokens: 12_000, durationMs: 4_200 });
  });

  it('AC-06-27: mã phiên phát ngay khi hãng mở phiên, một lần mỗi lượt; lượt đứt hay bị dừng cũng đã có', async () => {
    const opened = (events: readonly AgentEvent[]) => events.flatMap((e) => (e.type === 'provider_session' ? [e.sdkSessionId] : []));
    const [init, ...rest] = loadFixture('basic', CWD);
    if (init?.type !== 'system' || init.subtype !== 'init') throw new Error('fixture đổi: message đầu không phải init');
    const id = init.session_id;
    const whole = await runTurn(claude([init, init, ...rest]).provider, harness.input());
    expect(opened(whole.events)).toEqual([id]);
    expect(whole.events.at(-1)).toMatchObject({ type: 'done', sdkSessionId: id });
    const cut = await runTurn(claude([init]).provider, harness.input());
    expect([opened(cut.events), cut.events.at(-1)?.type]).toEqual([[id], 'error']);
    const stopped = await runTurn(claude([init], { hang: true }).provider, harness.input(), { abortAfterMs: 50 });
    expect([opened(stopped.events), stopped.events.at(-1)]).toEqual([[id], expect.objectContaining({ type: 'error', code: 'aborted' })]);
    expect(opened((await runTurn(claude([]).provider, harness.input())).events)).toEqual([]);
  });

  it('dừng (F06 R8): interrupt() trước, close() sau thời gian chờ; lượt kết thúc ngay', async () => {
    const spy = replayQuery(loadFixture('abort', CWD), { hang: true, models: MODELS });
    const provider = createClaudeProvider({ query: spy.query, env: { PATH: 'x' }, homeDir: CWD, stopGraceMs: 30 });
    const r = await runTurn(provider, harness.input(), { abortOnFirstEvent: true, abortAfterMs: 1_500 });
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'aborted' });
    expect(spy.interrupted()).toBe(true);
    expect(spy.closed()).toBe(false);
    await new Promise((res) => setTimeout(res, 60));
    expect(spy.closed()).toBe(true);
  });

  it('hook guard của engine chặn → tool_blocked, không phát tool_result cho call đó (fixture thật)', async () => {
    const toolGuard = () => Promise.resolve({ decision: 'deny' as const, rule: 'test-guard', reason: `S9 ${SECRET}`, guard: 'no-data' });
    const { provider } = claude(loadFixture('guard-blocked', CWD), { runHooks: true });
    const { events } = await runTurn(provider, harness.input({ toolGuard }));
    const blocked = events.filter((e) => e.type === 'tool_blocked');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ name: 'Read', rule: 'test-guard', guard: 'no-data' });
    expect(JSON.stringify(events)).not.toContain(SECRET);
    expect(events.some((e) => e.type === 'tool_result')).toBe(false);
    expect(events.at(-1)?.type).toBe('done');
  });

  it('hook lớp profile: tool ngoài profile bị chặn; StructuredOutput được phép khi có outputSchema', async () => {
    const call = (name: string) => msg({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: `t-${name}`, name, input: {} }] } });
    const { provider } = claude([call('Bash'), call('StructuredOutput'), result({ structured_output: { a: 1 } })], { runHooks: true });
    const { events } = await runTurn(provider, harness.input({ outputSchema: { type: 'object' } }));
    expect(events.filter((e) => e.type === 'tool_blocked').map((e) => (e.type === 'tool_blocked' ? e.name : ''))).toEqual(['Bash']);
    expect(events.at(-1)).toMatchObject({ type: 'done', structured: { a: 1 } });
  });

  it('option: effort, resume, persistSession, systemAppend, outputFormat, env allowlist + biến ép', async () => {
    const { spy, provider } = claude(loadFixture('basic', CWD), {}, { env: { PATH: 'p', OPENAI_API_KEY: 'o', TYPESAFE_API_KEY: 't', ANTHROPIC_API_KEY: 'a' } });
    await runTurn(provider, harness.input({ effort: 'high', resumeSessionId: 'sess-1', persistSession: false, systemAppend: 'X', outputSchema: { type: 'object' }, profile: 'workspace-write' }));
    const o = spy.lastOptions();
    expect(o).toMatchObject({ effort: 'high', resume: 'sess-1', persistSession: false, maxTurns: 4, model: 'haiku', cwd: CWD });
    expect(o?.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', excludeDynamicSections: true, append: 'X' });
    expect(o?.outputFormat).toEqual({ type: 'json_schema', schema: { type: 'object' } });
    expect(o?.env).toEqual({ PATH: 'p', ANTHROPIC_API_KEY: 'a', ...AGENT_ENV_FORCED, CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev', MAX_STRUCTURED_OUTPUT_RETRIES: '2', CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' });
    await runTurn(provider, harness.input({ profile: 'none' }));
    expect(spy.lastOptions()?.tools).toEqual([]);
  });

  it('AC-06-23: cùng vai trò, khác thư mục và khác memory → systemPrompt và danh sách tool giống hệt; phần khác chỉ ở message đầu', async () => {
    const { spy, provider } = claude(loadFixture('basic', CWD));
    const sent = async (cwd: string, memory: string) => {
      await runTurn(provider, harness.input({ cwd: path.resolve(cwd), prompt: `sửa lỗi\n${memory}`, systemAppend: 'vai trò', profile: 'workspace-write' }));
      const { systemPrompt, tools, allowedTools, cwd: at } = spy.lastOptions() ?? {};
      return { at, fixed: JSON.stringify({ systemPrompt, tools, allowedTools }) };
    };
    const [a, b] = [await sent('cay-mot', 'NHỚ MỘT'), await sent('cay-hai', 'NHỚ HAI')];
    expect(a.at).not.toBe(b.at);
    expect(a.fixed).toBe(b.fixed);
    expect(a.fixed).toContain('"excludeDynamicSections":true,"append":"vai trò"');
    for (const own of ['cay-mot', 'NHỚ']) expect(a.fixed).not.toContain(own);
  });

  it('T-06-47 (F06 R17, H8): configDir → CLAUDE_CONFIG_DIR riêng, đăng nhập đọc ở thư mục của dev, tắt auto-memory', async () => {
    const root = fs.mkdtempSync(path.join(FIXTURE_DIR, '..', 'tmp-cfg-'));
    try {
      const configDir = path.join(root, 'aidev-home', 'claude');
      const home = path.join(root, 'home');
      // Không có CLAUDE_CONFIG_DIR của dev → thư mục đăng nhập = ~/.claude; thư mục cấu hình được tạo trước khi mở CLI.
      const a = claude(loadFixture('basic', CWD), {}, { env: { PATH: 'p' }, homeDir: home, configDir });
      await runTurn(a.provider, harness.input());
      expect(a.spy.lastOptions()?.env).toMatchObject({
        CLAUDE_CONFIG_DIR: configDir,
        CLAUDE_SECURESTORAGE_CONFIG_DIR: path.join(home, '.claude'),
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      });
      expect(fs.statSync(configDir).isDirectory()).toBe(true);
      // Dev có CLAUDE_CONFIG_DIR riêng → đăng nhập đọc ở đó. `envAllow` mang khoá trùng tên khác hoa thường (env Windows)
      // không được lọt bản thứ hai: giá trị của adapter luôn thắng.
      const devDir = path.join(root, 'dev-claude');
      const b = claude(loadFixture('basic', CWD), {}, {
        env: { PATH: 'p', claude_config_dir: devDir, CLAUDE_CONFIG_DIR: devDir, claude_code_disable_auto_memory: '0' },
        envAllow: ['claude_config_dir', 'CLAUDE_CONFIG_DIR', 'claude_code_disable_auto_memory'],
        homeDir: home,
        configDir,
      });
      await runTurn(b.provider, harness.input());
      const env = b.spy.lastOptions()?.env ?? {};
      expect(env).toMatchObject({ CLAUDE_CONFIG_DIR: configDir, CLAUDE_SECURESTORAGE_CONFIG_DIR: devDir, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });
      for (const k of CLAUDE_DIR_ENV) expect(Object.keys(env).filter((e) => e.toUpperCase() === k), k).toEqual([k]);
      // listModels mở CLI với cùng thư mục (không để supportedModels ghi .claude.json vào ~/.claude).
      const c = claude([], {}, { env: { PATH: 'p' }, homeDir: home, configDir });
      await c.provider.listModels();
      expect(c.spy.lastOptions()?.env).toMatchObject({ CLAUDE_CONFIG_DIR: configDir, CLAUDE_SECURESTORAGE_CONFIG_DIR: path.join(home, '.claude') });
      // Không có configDir → như cũ: không đặt biến nào (CLI dùng thư mục mặc định).
      const d = claude(loadFixture('basic', CWD), {}, { env: { PATH: 'p' } });
      await runTurn(d.provider, harness.input());
      for (const k of CLAUDE_DIR_ENV) expect(d.spy.lastOptions()?.env).not.toHaveProperty(k);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('T-06-47: authStatus với configDir — chưa đăng nhập thì báo thư mục đã tìm; file đăng nhập chỉ nằm trong configDir không tính', async () => {
    const root = fs.mkdtempSync(path.join(FIXTURE_DIR, '..', 'tmp-auth-'));
    try {
      const home = path.join(root, 'home');
      const configDir = path.join(root, 'aidev-home', 'claude');
      const loginDir = path.join(home, '.claude');
      expect(claudeLoginDir({}, home)).toBe(loginDir);
      expect(claudeLoginDir({ CLAUDE_CONFIG_DIR: ' /x/dev ' }, home)).toBe('/x/dev');
      expect(claudeAuthStatus({}, home, configDir)).toEqual({ state: 'missing', detail: loginDir });
      // Đăng nhập bằng CLAUDE_CONFIG_DIR trỏ thẳng vào thư mục của aidev: CLI của aidev không đọc file này (đọc ở thư mục đăng nhập).
      fs.mkdirSync(configDir, { recursive: true });
      fs.writeFileSync(path.join(configDir, '.credentials.json'), '{}');
      expect(claudeAuthStatus({}, home, configDir)).toEqual({ state: 'missing', detail: loginDir });
      fs.mkdirSync(loginDir, { recursive: true });
      fs.writeFileSync(path.join(loginDir, '.credentials.json'), '{}');
      expect(claudeAuthStatus({}, home, configDir)).toEqual({ state: 'ok', method: 'cli-login' });
      expect(claudeAuthStatus({ CLAUDE_CODE_OAUTH_TOKEN: 't' }, path.join(root, 'nope'), configDir)).toEqual({ state: 'ok', method: 'env-key', detail: 'CLAUDE_CODE_OAUTH_TOKEN' });
      const p = createClaudeProvider({ query: replayQuery([]).query, env: {}, homeDir: path.join(root, 'nope'), configDir });
      expect(await p.authStatus()).toEqual({ state: 'missing', detail: path.join(root, 'nope', '.claude') });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('T-06-28: denyRules → settings.permissions.deny (không qua managedSettings); settingSources [] nên settings của repo / user không nạp', async () => {
    const { spy, provider } = claude(loadFixture('basic', CWD));
    const denyRules = ['Read(//c/Users/dev/.ssh/**)', 'Edit(//c/Users/dev/.ssh/**)', 'Read(**/.env*)'];
    await runTurn(provider, harness.input({ denyRules }));
    const o = spy.lastOptions();
    expect(o?.settings).toEqual({ permissions: { deny: denyRules } });
    expect(o?.managedSettings).not.toHaveProperty('permissions');
    expect(o?.settingSources).toEqual([]);
    expect(o?.permissionMode).toBe('dontAsk');
    await runTurn(provider, harness.input());
    expect(spy.lastOptions()).not.toHaveProperty('settings');
  });

  it('AC-06-30 (unit): không nhánh nào của hook PreToolUse trả allow', async () => {
    const ctx: ClaudeOptionsContext = { abortController: new AbortController(), onBlocked: () => undefined, stderr: () => undefined, env: {}, envAllow: [] };
    const guards: (AgentRunInput['toolGuard'] | undefined)[] = [
      undefined,
      () => Promise.resolve({ decision: 'pass' as const }),
      () => Promise.resolve({ decision: 'deny' as const, rule: 'sensitive', reason: 'x' }),
    ];
    const outs: unknown[] = [];
    for (const profile of ['read-only', 'workspace-write', 'none'] as const) {
      for (const toolGuard of guards) {
        const m = preToolUseHook({ ...harness.input({ profile, ...(toolGuard ? { toolGuard } : {}), outputSchema: { type: 'object' } }), signal: ctx.abortController.signal }, ctx);
        for (const tool_name of ['Read', 'Grep', 'Write', 'Bash', 'StructuredOutput', 'WebFetch', 'mcp__x__y']) {
          for (const hook of m.hooks) outs.push(await hook({ hook_event_name: 'PreToolUse', tool_name, tool_input: {}, tool_use_id: 't' } as never, 't', { signal: new AbortController().signal }));
        }
      }
    }
    expect(outs.length).toBe(3 * 3 * 7);
    for (const o of outs) {
      expect(JSON.stringify(o)).not.toMatch(/"allow"/);
      expect(o === null || typeof o !== 'object' || Object.keys(o).length === 0 || (o as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision === 'deny').toBe(true);
    }
    expect(outs.some((o) => JSON.stringify(o) === '{}')).toBe(true);
    // Lỗi trong guard → ném (SDK chặn vì onFailure: 'block'), không rơi về allow.
    const thrower = preToolUseHook({ ...harness.input({ toolGuard: () => Promise.reject(new Error('boom')) }), signal: ctx.abortController.signal }, ctx);
    expect(thrower.onFailure).toBe('block');
    // Hạn của hook theo engine (tổng timeout guard + biên, 02 §7.1); vắng → 15 s.
    expect(thrower.timeout).toBe(15);
    expect(preToolUseHook({ ...harness.input({ toolGuardTimeoutSec: 40 }), signal: ctx.abortController.signal }, ctx).timeout).toBe(40);
    await expect(thrower.hooks[0]?.({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: {}, tool_use_id: 't' } as never, 't', { signal: new AbortController().signal })).rejects.toThrow('boom');
  });

  it('listModels: từ supportedModels (fixture thật), có cache; lỗi → danh sách tĩnh', async () => {
    const { provider } = claude([]);
    const models = await provider.listModels();
    expect(models.find((m) => m.alias === 'haiku')).toMatchObject({ family: 'claude-haiku', costTier: 'low' });
    expect(await provider.listModels()).toBe(models);
    const broken = createClaudeProvider({ query: replayQuery([]).query, env: {} });
    expect((await broken.listModels()).map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku']);
  });

  it('AC-12-41: authStatus không tốn token, không đọc nội dung file, không có câu chữ cứng', async () => {
    expect(claudeAuthStatus({ ANTHROPIC_API_KEY: 'x' }, CWD)).toEqual({ state: 'ok', method: 'env-key', detail: 'ANTHROPIC_API_KEY' });
    // AC-12-41: không câu chữ cứng — hướng dẫn đăng nhập do UI dịch từ manifest.auth.loginHintKey + loginCommand.
    expect(claudeAuthStatus({}, path.join(CWD, 'nope'))).toEqual({ state: 'missing' });
    expect(createClaudeProvider().manifest.auth).toMatchObject({ loginHintKey: 'provider.claude.loginHint', loginCommand: 'claude' });
    const home = fs.mkdtempSync(path.join(FIXTURE_DIR, '..', 'tmp-home-'));
    try {
      fs.mkdirSync(path.join(home, '.claude'));
      fs.writeFileSync(path.join(home, '.claude', '.credentials.json'), '{}');
      expect(claudeAuthStatus({}, home)).toEqual({ state: 'ok', method: 'cli-login' });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
