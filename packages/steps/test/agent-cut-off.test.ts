// T-07-34 (F07 R3b, AC-07-30): chỉ bước `agent` tự soát (`fail_when`) báo `cutOff`; bước viết code thường vẫn dừng hay quay lui như trước.
import { AgentStepSchema, type AgentErrorCode, type AgentStep } from '@aidev/contracts';
import type { AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { agentStep, type AgentStepConfig } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const output_schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const step = (profile: string, more: object = {}, withMore: object = {}): AgentStep =>
  AgentStepSchema.parse({ id: 'code', uses: 'agent', with: { role: 'builder', profile, prompt: 'sửa', ...withMore }, ...more });
const lost = (code: AgentErrorCode, died?: true): AgentTurnResult => ({ ok: false, code, message: 'x', agent: null, ...(died ? { died } : {}) });

async function run(s: AgentStep, result: AgentTurnResult, over: Partial<StepContext<AgentStepConfig>> = {}) {
  const prompts: string[] = [];
  const r = await agentStep.run({
    ...NO_GATEWAYS, review: { ...NO_GATEWAYS.review, open: () => [] }, config: s.with, step: s, session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: 'P' }, project: null,
    stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null }, signal: new AbortController().signal, sleep: () => Promise.resolve(),
    agents: { run: (req) => (prompts.push(req.prompt), Promise.resolve(result)), noteRateLimited: () => undefined }, ...over,
  });
  return { r, prompts, end: r.status === 'failed' ? [r.reason, r.cutOff ?? false] : [r.status] };
}

const LOST = [['hết giờ', lost('timeout'), 'timeout'], ['mất mạng', lost('transient'), 'network'], ['tiến trình AI chết', lost('internal', true), 'died']] as const;

describe('steps/agent — lượt đứt vì lý do bên ngoài (T-07-34)', () => {
  it.each(LOST)('AC-07-30: %s → bước có `fail_when` báo `cutOff`', async (_n, res, why) => {
    for (const profile of ['read-only', 'workspace-write']) expect((await run(step(profile, { fail_when: 'not output.structured.ok' }, { output_schema }), res)).end).toEqual(['step_failed', why]);
  });

  it.each(LOST)('%s → bước viết code không có `fail_when` không báo `cutOff`', async (_n, res) => {
    const died = res.ok ? false : res.died === true;
    expect((await run(step('workspace-write'), res)).end).toEqual([died ? 'internal_error' : 'step_failed', false]);
    expect((await run(step('workspace-write', {}, { output_schema }), res)).end).toEqual([died ? 'config_error' : 'step_failed', false]);
  });

  it('không khởi động được, hết hạn mức, bị dừng → bước có `fail_when` cũng không báo `cutOff`', async () => {
    const judge = step('read-only', { fail_when: 'not output.structured.ok' }, { output_schema });
    const ends = await Promise.all((['internal', 'quota', 'auth', 'aborted', 'max_turns'] as const).map(async (c) => (await run(judge, lost(c))).end));
    expect(ends).toEqual([['config_error', false], ['agent_quota', false], ['provider_auth', false], ['step_failed', false], ['max_turns', false]]);
  });
});
