import { describe, expect, it } from 'vitest';
import {
  agentError,
  AgentEventSchema,
  classifyErrorText,
  pickAgentEnv,
  ProviderManifestSchema,
  redactSecrets,
  REDACTED,
  ROLE_REQUIREMENTS,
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
  });
});

describe('agent contract — pickAgentEnv (02 §5 allowlist)', () => {
  it('chỉ giữ base + biến cho phép, không phân biệt hoa thường', () => {
    const env = { Path: 'p', USERPROFILE: 'u', OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'a', TYPESAFE_API_KEY: 't', X: undefined };
    expect(pickAgentEnv(env, ['ANTHROPIC_API_KEY'])).toEqual({ Path: 'p', USERPROFILE: 'u', ANTHROPIC_API_KEY: 'a' });
  });
});

describe('agent contract — schema', () => {
  it('manifest: id là chuỗi tự do theo mẫu, roles hợp lệ', () => {
    const m = {
      id: 'gemini-cli',
      displayName: 'provider.gemini',
      roles: ['planner'],
      capabilities: { write: false, readScope: 'none', resume: false, slashCommands: false, isolationLevels: ['A'] },
      auth: { methods: ['env-key'], envKeys: ['GEMINI_API_KEY'], loginHint: 'x' },
    };
    expect(ProviderManifestSchema.parse(m).id).toBe('gemini-cli');
    expect(() => ProviderManifestSchema.parse({ ...m, id: 'Bad Id' })).toThrow();
    expect(() => ProviderManifestSchema.parse({ ...m, roles: ['boss'] })).toThrow();
  });

  it('event: từ chối mã lỗi lạ và token âm', () => {
    expect(AgentEventSchema.safeParse({ type: 'error', code: 'oops', message: '', retryable: false }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: 'usage', input: -1, output: 0, cacheRead: 0, cacheWrite: 0 }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: 'done', sdkSessionId: 's', finalText: 'ok', structured: { a: 1 } }).success).toBe(true);
  });

  it('bảng yêu cầu vai trò: implementer cần ghi, reviewer cần structured output', () => {
    expect(ROLE_REQUIREMENTS.implementer).toMatchObject({ profile: 'workspace-write', providerWrite: true });
    expect(ROLE_REQUIREMENTS.reviewer.structuredOutput).toBe(true);
  });
});
