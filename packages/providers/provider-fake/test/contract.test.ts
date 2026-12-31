import { describe, expect, it } from 'vitest';
import type { AgentEvent, AgentPartialText } from '@aidev/contracts';
import { providerContract, runTurn, type ContractHarness } from '@aidev/provider-testkit';
import { createFakeProvider, FAKE_PROFILE_TOOLS, partialTextSteps, scriptFromTranscript, type FakeStep } from '../src/index.ts';

const SECRET = ['sk', 'ant', 'api03', 'F'.repeat(28)].join('-');

const TRANSCRIPT: AgentEvent[] = [
  { type: 'text', text: 'Đọc file' },
  { type: 'tool_call', id: 't1', name: 'Read', input: { file_path: 'README.md' } },
  { type: 'tool_result', id: 't1', ok: true, summary: '12 dòng' },
  { type: 'usage', scope: 'call', input: 120, output: 30, cacheRead: 100, cacheWrite: 0 },
  { type: 'done', sdkSessionId: 'fake-1', finalText: 'OK' },
];

const fake = (script: FakeStep[]) => createFakeProvider({ script });

/** Lượt có session_total cộng dồn (như provider thật). */
const sessionTurn = (u: { input: number; output: number; cacheRead: number; cacheWrite: number }): FakeStep[] =>
  scriptFromTranscript([
    { type: 'usage', scope: 'call', input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    { type: 'usage', scope: 'session_total', ...u },
    { type: 'done', sdkSessionId: 'fake-s', finalText: 'OK' },
  ]);

const harness: ContractHarness = {
  label: 'fake',
  input: (over = {}) => ({
    cwd: '.',
    prompt: 'hi',
    model: 'fake-large',
    profile: 'read-only',
    limits: { maxTurns: 5, timeoutMin: 1 },
    ...over,
  }),
  basic: () => ({
    provider: fake(scriptFromTranscript(TRANSCRIPT)),
    expectUsage: { input: 120, output: 30, cacheRead: 100, cacheWrite: 0 },
    expectText: /^OK$/,
  }),
  images: () => {
    const p = fake(scriptFromTranscript(TRANSCRIPT));
    // Lượt không đọc được ảnh chỉ báo lỗi, không chạy kịch bản: coi như chưa mở.
    return { provider: p, sent: () => (p.images.at(-1)?.length === p.calls.at(-1)?.attachments?.length ? (p.images.at(-1) ?? null) : null) };
  },
  hanging: () => ({ provider: fake([{ kind: 'event', event: { type: 'text', text: '…' } }, { kind: 'hang' }]) }),
  errors: () => [
    { label: 'auth', provider: fake([{ kind: 'fail', message: 'Not logged in · Please run /login' }]), code: 'auth' },
    { label: 'quota', provider: fake([{ kind: 'fail', message: 'You have hit your usage limit' }]), code: 'quota' },
    {
      label: 'rate_limited + retryAfterMs',
      provider: fake([{ kind: 'fail', message: 'HTTP 429', code: 'rate_limited', retryAfterMs: 30_000 }]),
      code: 'rate_limited',
      expectRetryAfter: true,
    },
    { label: 'model', provider: fake([{ kind: 'fail', message: 'model_not_found' }]), code: 'model_unavailable' },
    { label: 'transient', provider: fake([{ kind: 'fail', message: 'API Error: 529 overloaded' }]), code: 'transient' },
    { label: 'secret trong lỗi', provider: fake([{ kind: 'fail', message: `boom key=${SECRET}` }]), code: 'internal', secret: SECRET },
    { label: 'kịch bản thiếu kết thúc', provider: fake([]), code: 'internal' },
  ],
  profile: (p) => {
    const tools = FAKE_PROFILE_TOOLS[p];
    return Promise.resolve({
      tools,
      write: tools.some((t) => t === 'Write' || t === 'Edit'),
      shell: tools.some((t) => t === 'Bash' || t === 'PowerShell'),
      network: false,
    });
  },
  maxTurns: () => ({ provider: fake([{ kind: 'fail', message: 'max turns', code: 'max_turns' }]) }),
  guarded: () => ({ provider: fake(scriptFromTranscript(TRANSCRIPT)) }),
  resume: () => ({
    first: { provider: fake(sessionTurn({ input: 100, output: 10, cacheRead: 0, cacheWrite: 80 })) },
    second: { provider: fake(sessionTurn({ input: 250, output: 25, cacheRead: 90, cacheWrite: 80 })), input: { resumeSessionId: 'fake-s' } },
    expectSecond: { input: 150, output: 15, cacheRead: 90, cacheWrite: 0 },
    expectSecondCostUsd: undefined,
  }),
  structured: () => ({
    provider: fake([{ kind: 'event', event: { type: 'done', sdkSessionId: 's', finalText: '{"ok":true}', structured: { ok: true } } }]),
    schema: { type: 'object' },
    check: (s) => expect(s).toEqual({ ok: true }),
  }),
  // provider-fake phát context theo kịch bản (F06 R15): `done.contextTokens` có trong kịch bản thì có ở event.
  contextUsage: () => ({
    reported: { provider: fake([{ kind: 'event', event: { type: 'done', sdkSessionId: 's', finalText: 'x', contextTokens: 124_000 } }]), expect: 124_000 },
    missing: { provider: fake(scriptFromTranscript(TRANSCRIPT)) },
  }),
};

describe('provider-fake — contract (provider-testkit)', () => {
  for (const c of providerContract(harness)) it(c.name, c.run, c.timeoutMs);
});

describe('provider-fake — riêng', () => {
  it('che secret trong text / tool_result, ghi lại input', async () => {
    const p = createFakeProvider({
      script: [
        { kind: 'event', event: { type: 'tool_call', id: 'x', name: 'Bash', input: {} } },
        { kind: 'event', event: { type: 'tool_result', id: 'x', ok: false, summary: `token=${SECRET}` } },
        { kind: 'event', event: { type: 'text', text: SECRET } },
        { kind: 'event', event: { type: 'tool_blocked', id: 'x', name: 'Bash', rule: 'profile', reason: SECRET } },
        { kind: 'delay', ms: 1 },
        { kind: 'event', event: { type: 'error', code: 'internal', message: SECRET, retryable: false } },
      ],
    });
    const { events } = await runTurn(p, harness.input());
    expect(JSON.stringify(events)).not.toContain(SECRET);
    expect(p.calls).toHaveLength(1);
  });

  it('script dạng hàm nhận input', async () => {
    const p = createFakeProvider({ script: (i) => [{ kind: 'event', event: { type: 'done', sdkSessionId: 's', finalText: i.model } }] });
    const { events } = await runTurn(p, harness.input({ model: 'fake-small' }));
    expect(events.at(-1)).toMatchObject({ type: 'done', finalText: 'fake-small' });
  });

  it('chữ dở (T-04-34): mẩu gọi onPartialText theo thứ tự, trước bản text đầy đủ; không nghe → dãy event như cũ', async () => {
    const script: FakeStep[] = [{ kind: 'partial', partial: { type: 'delta', text: 'bỏ' } }, { kind: 'partial', partial: { type: 'discard' } }, ...partialTextSteps(['Xin ', 'chào']), ...scriptFromTranscript(TRANSCRIPT.slice(-2))];
    const log: (AgentPartialText | AgentEvent)[] = [];
    const run = createFakeProvider({ script }).run({ ...harness.input(), signal: new AbortController().signal, onPartialText: (p) => log.push(p) });
    for await (const e of run) log.push(e);
    expect(log.slice(0, 5)).toEqual([
      { type: 'delta', text: 'bỏ' }, { type: 'discard' }, { type: 'delta', text: 'Xin ' }, { type: 'delta', text: 'chào' }, { type: 'text', text: 'Xin chào' },
    ]);
    const { events } = await runTurn(createFakeProvider({ script }), harness.input());
    expect(events).toEqual(log.filter((x) => x.type !== 'delta' && x.type !== 'discard'));
  });

  it('until (T-04-34): dừng ở đó tới khi `ready()` đúng; bị dừng trong lúc chờ → lượt kết thúc `aborted`', async () => {
    let open = false;
    const script: FakeStep[] = [...partialTextSteps(['Xin ']), { kind: 'until', ready: () => open }, ...scriptFromTranscript(TRANSCRIPT.slice(-2))];
    const types: string[] = [];
    for await (const e of createFakeProvider({ script }).run({ ...harness.input(), signal: new AbortController().signal })) {
      types.push(e.type);
      if (e.type === 'text') setTimeout(() => { types.push('mở'); open = true; }, 120);
    }
    expect(types).toEqual(['text', 'mở', 'usage', 'done']);

    open = false;
    const ac = new AbortController();
    const seen: AgentEvent[] = [];
    for await (const e of createFakeProvider({ script }).run({ ...harness.input(), signal: ac.signal })) {
      seen.push(e);
      if (e.type === 'text') setTimeout(() => ac.abort(), 20);
    }
    expect(seen.at(-1)).toMatchObject({ type: 'error', code: 'aborted' });
  });
});
