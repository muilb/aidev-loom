// T-06-55 (F06 R1, F15 R22, R26, R46): bước `agent` hỏi `ctx.memory.select` một lần và đặt khối ở đầu message.
import { AgentStepSchema, type AgentStep, type MemorySelectRequest, type ModelInfo } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { agentStep, type AgentStepConfig } from '../src/index.ts';

const BLOCK = '<project-memory note="x">\n- [m1] ghi nhớ\n</project-memory>';
const MODEL: ModelInfo = { id: 'lon', family: 'fake', capabilities: { structuredOutput: true, effort: [], contextTokens: 1_000_000 }, costTier: 'mid' };
const ok = (over: object = {}): AgentTurnResult => ({ ok: true, finalText: 'xong', sdkSessionId: 'sdk-1', agent: { provider: 'fake', model: 'lon' }, ...over });

interface Options {
  with?: object;
  step?: object;
  projectId?: string | null;
  model?: ModelInfo | null;
  select?: (req: MemorySelectRequest) => Promise<{ block: string | null; blockHash: string | null }>;
  results?: AgentTurnResult[];
  ctx?: Partial<StepContext<AgentStepConfig>>;
}

async function run(o: Options = {}) {
  const step: AgentStep = AgentStepSchema.parse({ id: 'code', uses: 'agent', ...o.step, with: { role: 'implementer', profile: 'read-only', prompt: 'Làm', ...o.with } });
  const calls: AgentTurnRequest[] = [];
  const asked: MemorySelectRequest[] = [];
  const roles: string[] = [];
  const results = [...(o.results ?? [])];
  const select = o.select ?? (() => Promise.resolve({ block: BLOCK, blockHash: 'h' }));
  const c: StepContext<AgentStepConfig> = {
    ...NO_GATEWAYS, config: step.with, step,
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: o.projectId === undefined ? 'P' : o.projectId },
    project: null, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null },
    memory: { select: (req) => (asked.push(req), select(req)) },
    agents: {
      run: (req) => (calls.push(req), Promise.resolve(results.shift() ?? ok())), noteRateLimited: () => {},
      model: (role) => (roles.push(role), Promise.resolve(o.model === undefined ? MODEL : o.model)),
    },
    signal: new AbortController().signal, sleep: () => Promise.resolve(), ...o.ctx,
  };
  return { result: await agentStep.run(c), calls, asked, roles };
}

describe('steps/agent — khối memory (T-06-55)', () => {
  it('F15 R22: khối đứng đầu message, trước prompt, không ở systemAppend; select nhận bước, vai trò, profile, model của lượt', async () => {
    const { result, calls, asked, roles } = await run();
    expect(result.status).toBe('passed');
    expect(calls[0]?.prompt).toBe(`${BLOCK}\n\nLàm`);
    expect(calls[0]?.systemAppend).not.toContain('project-memory');
    expect(asked).toEqual([{ stepRunId: 'R', stepId: 'code', role: 'implementer', profile: 'read-only', model: MODEL, config: undefined }]);
    expect(roles).toEqual(['implementer']);
  });

  it('F15 R14: mức của bước đi tới select; `memory: off` → không hỏi, không chèn', async () => {
    expect((await run({ with: { memory: { level: 'deep' } } })).asked[0]?.config).toEqual({ level: 'deep' });
    const off = await run({ with: { memory: 'off' } });
    expect([off.asked, off.calls[0]?.prompt]).toEqual([[], 'Làm']);
  });

  it('F15 R32: select trả block null → message đúng bằng prompt', async () => {
    const { calls } = await run({ select: () => Promise.resolve({ block: null, blockHash: null }) });
    expect(calls[0]?.prompt).toBe('Làm');
  });

  it('session không có project, chat (Q1-F15-2) → không hỏi memory', async () => {
    expect((await run({ projectId: null })).asked).toEqual([]);
    const chat = await run({ step: { loop: 'input' }, with: { role: 'assistant', profile: 'chat' } });
    expect([chat.asked, chat.calls[0]?.prompt]).toEqual([[], 'Làm']);
  });

  it('F15 R46: provider không liệt kê model → select vẫn được gọi, contextTokens vắng (trần theo mặc định)', async () => {
    const { asked, calls } = await run({ model: null });
    expect(asked[0]?.model.capabilities.contextTokens).toBeUndefined();
    expect(calls[0]?.prompt).toContain('<project-memory');
  });

  it('F15 R18: select lỗi → bước vẫn chạy, không có khối', async () => {
    const { result, calls } = await run({ select: () => Promise.reject(new Error('đĩa đầy')) });
    expect([result.status, calls[0]?.prompt]).toEqual(['passed', 'Làm']);
  });

  it('slash command: lệnh vẫn đứng đầu, khối memory ở sau', async () => {
    const plugin = { path: 'x', name: 'repo', commands: ['chay'], skills: [], projectInstructions: null };
    const calls: AgentTurnRequest[] = [];
    await run({ with: { prompt: '/chay a' }, ctx: { agents: { run: (r) => (calls.push(r), Promise.resolve(ok())), noteRateLimited: () => {}, plugin: () => Promise.resolve(plugin) } } });
    expect(calls[0]?.prompt).toBe(`/repo:chay a\n\n${BLOCK}`);
  });

  it('thử lại vì output sai schema: chỉ hỏi memory một lần cho cả bước', async () => {
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
    const { asked, calls } = await run({ with: { output_schema: schema }, results: [ok({ structured: { ok: 'sai' } }), ok({ structured: { ok: true } })] });
    expect([asked.length, calls.length]).toEqual([1, 2]);
  });
});
