// F07 R3b: dấu `died` của provider không được rơi ở lõi, vì bước review dựa vào nó để chạy lại.
import { WorkflowSchema, type SessionDetail } from '@aidev/contracts';
import { afterEach, expect, it } from 'vitest';
import type { AgentTurnResult, StepType } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';
let ch: ChatHarness | undefined;
afterEach(() => { ch?.dispose(); ch = undefined; });
it('F07 R3b: `died` của provider tới tay bước; lỗi `internal` khác thì không có', async () => {
  const seen: AgentTurnResult[] = [];
  const ask: StepType = {
    id: 'agent', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: async (ctx) => {
      for (let i = 0; i < 2; i++) seen.push(await ctx.agents.run({ role: 'implementer', profile: 'read-only', prompt: 'x', maxTurns: 1, timeoutMin: 1, continueSession: false }));
      return { status: 'passed', output: {} };
    },
  };
  const wf = WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: [{ id: 'hoi', uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'x' } }] });
  ch = chatHarness({ workflows: [wf], agentStep: ask });
  for (const died of [{ died: true as const }, {}]) {
    ch.fake.push(() => [{ type: 'provider_session', sdkSessionId: 'p' }, { type: 'usage', scope: 'call', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, { type: 'error', code: 'internal', message: 'x', retryable: false, ...died }]);
  }
  await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID });
  await ch.settle();
  expect(seen.map((r) => !r.ok && [r.code, r.died])).toEqual([['internal', true], ['internal', undefined]]);
});
