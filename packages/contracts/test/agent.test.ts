import { describe, expect, it } from 'vitest';
import {
  AGENT_ENV_FORCED,
  agentError,
  AgentEventSchema,
  budgetTokens,
  providerProfile,
  turnUsage,
  UsageAccountingError,
  classifyErrorText,
  pickAgentEnv,
  PLUGINS_LOADED_LIMITS,
  ProviderManifestSchema,
  redactSecrets,
  REDACTED,
  ROLE_REQUIREMENTS,
  TranscriptEntrySchema,
} from '../src/index.ts';

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const FAKE_KEY = ['sk', 'ant', 'api03', 'A'.repeat(30)].join('-');

describe('agent contract — redactSecrets', () => {
  it('che khoá kiểu sk-, Bearer, gán key=value, idempotent', () => {
    const text = `boom ${FAKE_KEY} Authorization: Bearer abcdefghijklmnop ANTHROPIC_API_KEY=${'z'.repeat(20)} password: hunter22`;
    const once = redactSecrets(text);
    expect(once).not.toContain(FAKE_KEY);
    expect(once).not.toContain('abcdefghijklmnop');
    expect(once).not.toContain('z'.repeat(20));
    expect(once).not.toContain('hunter22');
    expect(once).toContain(REDACTED);
    expect(redactSecrets(once)).toBe(once);
  });

  it('giữ nguyên văn bản thường', () => {
    expect(redactSecrets('model claude-x does not exist')).toBe('model claude-x does not exist');
  });
});

describe('agent contract — classifyErrorText', () => {
  it.each([
    ['You have hit your usage limit', 'quota'],
    ['insufficient_quota', 'quota'],
    ['You exceeded your current quota', 'quota'],
    ['Unauthorized: cannot read quota for this account', 'auth'],
    ["You've hit your usage limit. Please run /login to switch account", 'quota'],
    ['HTTP 429 Too Many Requests', 'rate_limited'],
    ['rate_limit_error', 'rate_limited'],
    ['Not logged in · Please run /login', 'auth'],
    ['status: 401', 'auth'],
    ['The model `gpt-x` does not exist or you do not have access to it.', 'model_unavailable'],
    ['model_not_found', 'model_unavailable'],
    ['API Error: 529 overloaded', 'transient'],
    ['stream disconnected before completion', 'transient'],
    ['something odd', 'internal'],
  ] as const)('%s → %s', (text, code) => {
    expect(classifyErrorText(text)).toBe(code);
  });
});

describe('agent contract — agentError', () => {
  it('retryable theo mã, retryAfterMs chỉ cho rate_limited, message đã che', () => {
    expect(agentError('transient', 'x')).toMatchObject({ retryable: true });
    expect(agentError('auth', `bad ${FAKE_KEY}`)).toEqual({ type: 'error', code: 'auth', message: `bad ${REDACTED}`, retryable: false });
    expect(agentError('rate_limited', 'slow', 1234.4)).toMatchObject({ retryable: true, retryAfterMs: 1234 });
    expect(agentError('quota', 'x', 50)).not.toHaveProperty('retryAfterMs');
    expect(AgentEventSchema.parse(agentError('quota', 'x', undefined, 1_800_000_000_000.4))).toMatchObject({ retryable: false, availableAt: 1_800_000_000_000 });
    expect(agentError('rate_limited', 'x', 50, 1_800_000_000_000)).not.toHaveProperty('availableAt');
  });
});

describe('agent contract — pickAgentEnv (02 §5 allowlist)', () => {
  it('chỉ giữ base + biến cho phép, không phân biệt hoa thường', () => {
    const env = { Path: 'p', USERPROFILE: 'u', OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'a', TYPESAFE_API_KEY: 't', X: undefined };
    expect(pickAgentEnv(env, ['ANTHROPIC_API_KEY'])).toEqual({ Path: 'p', USERPROFILE: 'u', ANTHROPIC_API_KEY: 'a', ...AGENT_ENV_FORCED });
    // Biến ép thắng giá trị nguồn (kể cả khác hoa thường).
    expect(pickAgentEnv({ nodefaultcurrentdirectoryinexepath: '0' }, ['NoDefaultCurrentDirectoryInExePath'])).toEqual({ ...AGENT_ENV_FORCED });
    // Biến hệ thống Windows không chứa secret (B12).
    expect(pickAgentEnv({ LOCALAPPDATA: 'l', SystemRoot: 'C:/Windows' }, [])).toMatchObject({ LOCALAPPDATA: 'l', SystemRoot: 'C:/Windows' });
  });
});

describe('agent contract — schema', () => {
  it('manifest: id là chuỗi tự do theo mẫu, roles hợp lệ', () => {
    const m = {
      id: 'gemini-cli',
      displayName: 'provider.gemini',
      roles: ['planner'],
      capabilities: { write: false, readScope: 'none', resume: false, slashCommands: false, maxTurns: false, isolationLevels: ['A'] },
      auth: { methods: ['env-key'], envKeys: ['GEMINI_API_KEY'], loginHintKey: 'provider.gemini.loginHint' },
    };
    expect(ProviderManifestSchema.parse(m).id).toBe('gemini-cli');
    expect(() => ProviderManifestSchema.parse({ ...m, id: 'Bad Id' })).toThrow();
    expect(() => ProviderManifestSchema.parse({ ...m, roles: ['boss'] })).toThrow();
  });

  it('event: từ chối mã lỗi lạ và token âm', () => {
    expect(AgentEventSchema.safeParse({ type: 'error', code: 'oops', message: '', retryable: false }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: 'usage', scope: 'call', input: -1, output: 0, cacheRead: 0, cacheWrite: 0 }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: 'done', sdkSessionId: 's', finalText: 'ok', structured: { a: 1 } }).success).toBe(true);
  });

  it('bảng yêu cầu vai trò: implementer cần ghi, reviewer cần structured output', () => {
    expect(ROLE_REQUIREMENTS.implementer).toMatchObject({ profile: 'workspace-write', providerWrite: true });
    expect(ROLE_REQUIREMENTS.reviewer.structuredOutput).toBe(true);
  });
});

describe('agent contract — usage và profile (02 §5, §7.1, §14.2)', () => {
  const u = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({ input, output, cacheRead, cacheWrite });
  const call = (x: ReturnType<typeof u>) => ({ type: 'usage' as const, scope: 'call' as const, ...x });
  const total = (x: ReturnType<typeof u>) => ({ type: 'usage' as const, scope: 'session_total' as const, ...x });

  it('turnUsage: có session_total → trừ mốc, thay tổng tạm các call; mốc mới = session_total', () => {
    const r = turnUsage([call(u(10, 1)), call(u(20, 2)), total(u(250, 25, 90, 10))], u(100, 10, 0, 10));
    expect(r.calls).toEqual(u(30, 3));
    expect(r.total).toEqual(u(150, 15, 90, 0));
    expect(r.nextBaseline).toEqual(u(250, 25, 90, 10));
  });

  it('turnUsage: lượt lỗi không có session_total → tổng các call, giữ mốc', () => {
    const r = turnUsage([call(u(10, 1)), call(u(5, 0, 5))], u(100, 10));
    expect(r.total).toEqual(u(15, 1, 5));
    expect(r.nextBaseline).toEqual(u(100, 10));
  });

  it('turnUsage: session_total nhỏ hơn mốc → UsageAccountingError (internal), không làm tròn về 0', () => {
    expect(() => turnUsage([total(u(90, 25, 90, 10))], u(100, 10, 0, 10))).toThrow(UsageAccountingError);
    expect(() => turnUsage([total(u(200, 5))], u(100, 10))).toThrow(/session_total nhỏ hơn mốc/);
  });

  it('turnUsage: costUsd của session_total trừ mốc; không báo → trống; chi phí giảm → lỗi (F06 R4)', () => {
    const withCost = (x: ReturnType<typeof u>, costUsd: number) => ({ ...total(x), costUsd });
    const r = turnUsage([withCost(u(250, 25), 0.003)], { ...u(100, 10), costUsd: 0.001 });
    expect(r.costUsd).toBeCloseTo(0.002, 12);
    expect(r.nextBaseline).toEqual({ ...u(250, 25), costUsd: 0.003 });
    expect(turnUsage([total(u(250, 25))], u(100, 10)).costUsd).toBeUndefined();
    expect(turnUsage([call(u(1, 1))]).costUsd).toBeUndefined();
    expect(() => turnUsage([withCost(u(250, 25), 0.001)], { ...u(100, 10), costUsd: 0.002 })).toThrow(UsageAccountingError);
  });

  it('budgetTokens: input − 0,9 × cacheRead + output', () => {
    expect(budgetTokens(u(1000, 100, 800))).toBe(380);
  });

  it('providerProfile: chat → read-only (có project) / none (không project); profile khác giữ nguyên', () => {
    expect(providerProfile('chat', true)).toBe('read-only');
    expect(providerProfile('chat', false)).toBe('none');
    expect(providerProfile('workspace-write', false)).toBe('workspace-write');
  });

  it('schema: usage cần scope; compacted; mã max_turns không thử lại', () => {
    expect(AgentEventSchema.safeParse({ type: 'usage', input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: 'compacted', trigger: 'auto', preTokens: 10, postTokens: 2 }).success).toBe(true);
    expect(agentError('max_turns', 'x').retryable).toBe(false);
  });

  it('schema: plugins_loaded (F06 R2b) — tên / đường dẫn có trần, danh sách có trần, vào được transcript', () => {
    const ok = { type: 'plugins_loaded', plugins: [{ name: 'repo', path: '/tmp/plugin' }, { name: 'it-tools' }], skills: ['repo:review', 'it-tools:x'] };
    expect(AgentEventSchema.safeParse(ok).success).toBe(true);
    expect(AgentEventSchema.safeParse({ ...ok, truncated: true }).success).toBe(true);
    expect(AgentEventSchema.safeParse({ ...ok, truncated: false }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ ...ok, plugins: [{ name: '' }] }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ ...ok, skills: ['x'.repeat(PLUGINS_LOADED_LIMITS.name + 1)] }).success).toBe(false);
    const many = Array.from({ length: PLUGINS_LOADED_LIMITS.plugins + 1 }, (_, i) => ({ name: `p${i}` }));
    expect(AgentEventSchema.safeParse({ ...ok, plugins: many }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: 'plugins_loaded', plugins: [] }).success).toBe(false);
    const entry = { id: 't1:3', stepRunId: '01JZ0000000000000000000000', turn: 1, ts: 1_798_000_000_000, item: ok };
    expect(TranscriptEntrySchema.safeParse(entry).success).toBe(true);
  });
});
