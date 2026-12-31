// T-06-20: `output_schema` của bước agent (F06 R7, ADR-003, AC-06-35 phần engine).
import { AgentStepSchema, type AgentStep } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { agentStep, type AgentStepConfig } from '../src/index.ts';
import { clipIssues, MAX_ISSUE_CHARS, MAX_OUTPUT_ISSUES } from '../src/agent/output.ts';

const SCHEMA = {
  type: 'object',
  properties: { verdict: { type: 'string', enum: ['pass', 'fail'] }, score: { type: 'integer' } },
  required: ['verdict', 'score'],
  additionalProperties: false,
};
const STEP: AgentStep = AgentStepSchema.parse({
  id: 'judge', uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'chấm', output_schema: SCHEMA },
});
const AGENT = { provider: 'fake', model: 'm' };
/** Chuỗi UTF-16 không có surrogate lẻ (như `String.prototype.isWellFormed`, ES2024). */
const wellFormed = (t: string): boolean => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(t);
const ok = (structured: unknown, sdk = 'sdk-1'): AgentTurnResult => ({ ok: true, finalText: 'xong', sdkSessionId: sdk, agent: AGENT, ...(structured !== undefined ? { structured } : {}) });
const err = (code: Extract<AgentTurnResult, { ok: false }>['code']): AgentTurnResult => ({ ok: false, code, message: `lỗi ${code}`, agent: AGENT });

function run(results: AgentTurnResult[], config: Partial<AgentStepConfig> = {}) {
  const calls: AgentTurnRequest[] = [];
  const c: StepContext<AgentStepConfig> = {
    ...NO_GATEWAYS,
    config: { ...STEP.with, ...config },
    step: STEP,
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: null },
    project: null,
    stepRunId: 'R',
    attempt: 1,
    iteration: 1,
    cause: 'start',
    turn: { index: 1, input: null },
    agents: {
      run: (req) => {
        calls.push(req);
        return Promise.resolve(results.shift() ?? ok({ verdict: 'pass', score: 1 }));
      },
      noteRateLimited: () => {},
    },
    signal: new AbortController().signal,
    sleep: () => Promise.resolve(),
  };
  return { result: agentStep.run(c), calls };
}

describe('steps/agent — output_schema (T-06-20, F06 R7)', () => {
  it('structured hợp lệ → passed, outputSchema gửi kèm lượt, một lượt', async () => {
    const { result, calls } = run([ok({ verdict: 'pass', score: 3 })]);
    expect(await result).toEqual({ status: 'passed', output: { finalText: 'xong', sdkSessionId: 'sdk-1', filesChanged: [], structured: { verdict: 'pass', score: 3 } } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ outputSchema: SCHEMA });
    expect(calls[0]).not.toHaveProperty('resumeSessionId');
  });

  it('AC-06-35: sai schema hai lần → failed output_invalid, đúng một lượt thử lại bằng resume kèm lỗi validate', async () => {
    const { result, calls } = run([ok({ verdict: 'maybe', score: 1 }), ok({ verdict: 'pass' }, 'sdk-1')]);
    const r = await result;
    expect(r).toMatchObject({ status: 'failed', reason: 'output_invalid' });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ resumeSessionId: 'sdk-1', outputSchema: SCHEMA, continueSession: false });
    expect(calls[1]?.prompt).toContain('verdict:');
    expect(calls[1]?.prompt).not.toContain('chấm');
    // Kernel không resume được (phiên mất, khác provider) → dùng prompt đủ đề bài.
    expect(calls[1]?.freshPrompt?.startsWith('chấm\n')).toBe(true);
    expect(calls[1]?.freshPrompt).toContain('verdict:');
  });

  it('lượt 1 thiếu structured → thử lại; lượt 2 hợp lệ → passed theo lượt 2', async () => {
    const { result, calls } = run([ok(undefined, 'sdk-A'), ok({ verdict: 'fail', score: 0 }, 'sdk-A')]);
    expect(await result).toMatchObject({ status: 'passed', output: { structured: { verdict: 'fail', score: 0 } } });
    expect(calls[1]).toMatchObject({ resumeSessionId: 'sdk-A' });
    expect(calls[1]?.prompt).toContain('không có structured output');
  });

  it('error schema → thử lại một lần (không biết phiên → không resume); lần hai vẫn schema → output_invalid', async () => {
    const { result, calls } = run([err('schema'), err('schema')]);
    expect(await result).toMatchObject({ status: 'failed', reason: 'output_invalid' });
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toHaveProperty('resumeSessionId');
    // Phiên mới: lượt thử lại phải có đề bài gốc, không chỉ lời nhắc lỗi.
    expect(calls[1]?.prompt.startsWith('chấm\n')).toBe(true);
    expect(calls[1]?.prompt).toContain('lỗi schema');
  });

  it('vendor từ chối schema (internal) → config_error, không thử lại; lỗi khác giữ reason cũ', async () => {
    const rejected = run([err('internal')]);
    expect(await rejected.result).toMatchObject({ status: 'failed', reason: 'config_error' });
    expect(rejected.calls).toHaveLength(1);
    const auth = run([err('auth')]);
    expect(await auth.result).toMatchObject({ status: 'failed', reason: 'provider_auth' });
    const onRetry = run([ok({ score: 1 }), err('max_turns')]);
    expect(await onRetry.result).toMatchObject({ status: 'failed', reason: 'max_turns' });
  });

  it('F07 R3: đứt stream trong lượt có schema → thử lại một lần; lỗi tạm khác vẫn thử lại hai lần', async () => {
    const lost: AgentTurnResult = { ok: false, code: 'transient', message: 'codex: stream disconnected before completion', agent: AGENT };
    const good = ok({ verdict: 'pass', score: 1 });
    const once = run([lost, good]);
    expect(await once.result).toMatchObject({ status: 'passed' });
    const twice = run([lost, lost, good]);
    expect(await twice.result).toMatchObject({ status: 'failed', reason: 'step_failed' });
    expect(twice.calls).toHaveLength(2);
    const busy = run([err('transient'), lost, good]);
    expect(await busy.result).toMatchObject({ status: 'passed' });
    const busyTwice = run([err('transient'), err('transient'), good]);
    expect(await busyTwice.result).toMatchObject({ status: 'passed' });
  });

  it(`lỗi validate đưa vào lượt thử lại tối đa ${MAX_OUTPUT_ISSUES}`, async () => {
    const wide = {
      type: 'object',
      properties: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => [k, { type: 'string' }])),
      required: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      additionalProperties: false,
    };
    const { result, calls } = run([ok({}), ok(Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => [k, 'x'])))], { output_schema: wide });
    expect(await result).toMatchObject({ status: 'passed' });
    expect(calls[1]?.prompt.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(MAX_OUTPUT_ISSUES);
  });

  it(`lỗi validate dài bị cắt: mỗi lỗi ≤ ${MAX_ISSUE_CHARS} ký tự (prompt và message)`, async () => {
    const strict = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
    const junk = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`khoa_la_${i}`, i]));
    const { result, calls } = run([ok(junk), ok(junk)], { output_schema: strict });
    const r = await result;
    expect(r).toMatchObject({ status: 'failed', reason: 'output_invalid' });
    const issueLines = (calls[1]?.prompt ?? '').split('\n').filter((l) => l.startsWith('- '));
    // Lỗi "khoá lạ" (~47 000 ký tự) vẫn có mặt, đã cắt.
    expect(issueLines.some((l) => l.includes('khoa_la_0'))).toBe(true);
    for (const l of issueLines) expect(l.length).toBeLessThanOrEqual(MAX_ISSUE_CHARS + 3);
    expect(calls[1]?.prompt.length).toBeLessThan(2_500);
    expect(calls[1]?.freshPrompt?.length).toBeLessThan(2_500);
    expect(r.status === 'failed' ? (r.message ?? '').length : 0).toBeLessThan(2_000);
  });

  it('cắt lỗi theo code point: tên khoá emoji không bị cắt đôi cặp surrogate (prompt thử lại hợp lệ UTF-16)', async () => {
    // Ở hai độ lệch '' / 'a', một trong hai rơi giữa cặp surrogate nếu cắt theo đơn vị UTF-16.
    for (const pad of ['', 'a']) {
      const [clipped] = clipIssues([pad + '😀'.repeat(400)]);
      expect(wellFormed(clipped ?? '')).toBe(true);
      expect(Array.from(clipped ?? '')).toHaveLength(MAX_ISSUE_CHARS + 1);
    }
    const strict = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
    for (const pad of ['', 'b']) {
      const junk = { [`${pad}${'😀'.repeat(400)}`]: 1 };
      const { result, calls } = run([ok(junk), ok(junk)], { output_schema: strict });
      const r = await result;
      expect(wellFormed(calls[1]?.prompt ?? '')).toBe(true);
      expect(wellFormed(calls[1]?.freshPrompt ?? '')).toBe(true);
      expect(r.status === 'failed' && wellFormed(r.message ?? '')).toBe(true);
    }
  });

  it('output_schema ngoài tập con strict → config_error, không gọi agent', async () => {
    const { result, calls } = run([], { output_schema: { type: 'object', properties: { a: { type: 'string' } } } });
    expect(await result).toMatchObject({ status: 'failed', reason: 'config_error' });
    expect(calls).toHaveLength(0);
  });

  it('không có output_schema: structured của lượt đi thẳng vào output (như Phase 1)', async () => {
    const { result, calls } = run([ok({ any: 1 })], { output_schema: undefined });
    expect(await result).toMatchObject({ status: 'passed', output: { structured: { any: 1 } } });
    expect(calls[0]).not.toHaveProperty('outputSchema');
  });
});
