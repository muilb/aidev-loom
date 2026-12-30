// T-05-35 (F05 R7, AC-05-05; F07 R6): bước `review` giả trong chạy thử. Bước `review` chưa đăng ký (T-07-09), nên ở đây bảng loại bước
// được thêm schema thật của nó; runner và vòng đời finding là của thật.
import { randomBytes } from 'node:crypto';
import type * as Contracts from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

vi.mock('@aidev/contracts', async (importOriginal) => {
  const real = await importOriginal<typeof Contracts>();
  return { ...real, workflowStepConfig: (uses: string) => (uses === 'review' ? real.ReviewStepWithSchema : real.workflowStepConfig(uses)) };
});

const RING: Contracts.AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const back = (max: number) => `    on_fail: { goto: code, max_attempts: ${max}, feedback: findings }\n`;
const review = (id: string) => `  - id: ${id}\n    uses: review\n${back(5)}    with: {}\n`;
const check = `  - id: test\n    uses: check\n${back(5)}    with: { checks: [unit] }\n`;
const flow = (...steps: string[]) =>
  `schema: aidev/workflow@1\nid: thu\ntitle: Thử\nsteps:\n  - id: code\n    uses: agent\n    with: { role: implementer, profile: workspace-write, prompt: làm }\n${steps.join('')}`;

let engine: Engine | undefined;
afterEach(() => {
  engine?.close();
  engine = undefined;
});

async function run(yaml: string, fail: Record<string, number>) {
  engine ??= startEngine({ aidevHome: tempHome(), keyring: RING, providers: createProviderRegistry(), git: null });
  const r = await engine.dispatch({ apiVersion: 1, id: 'c1', kind: 'query', name: 'workflow.dryRun', input: { yaml, scenario: { fail } } } as never) as
    { ok: true; output: Contracts.DryRunOutput } | { ok: false; error: object };
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const mark = { passed: '✓', failed: '✕', skipped: '-' };
  return { path: r.output.runs.map((x) => x.stepId + mark[x.result]).join(' '), end: r.output.end };
}

const DONE = { state: 'succeeded', reason: null };

describe('engine-host: chạy thử bước review (T-05-35)', () => {
  it('AC-05-05, F07 R6: review trượt hai vòng liền → dừng ở vòng hai với lý do `stuck`, dù còn lần sửa', async () => {
    expect(await run(flow(review('soat')), { soat: 5 })).toEqual({ path: 'code✓ soat✕ code✓ soat✕', end: { state: 'failed', reason: 'stuck' } });
  });

  it('AC-05-05: review trượt một lần rồi đạt → quay về code rồi đi tiếp, không tính là kẹt', async () => {
    expect(await run(flow(review('soat')), { soat: 1 })).toEqual({ path: 'code✓ soat✕ code✓ soat✓', end: DONE });
  });

  it('AC-05-05: hai bước review khác nhau trượt liền nhau → không tính là kẹt', async () => {
    expect(await run(flow(review('soat'), review('soat2')), { soat: 1, soat2: 1 })).toEqual({
      path: 'code✓ soat✕ code✓ soat✓ soat2✕ code✓ soat✓ soat2✓', end: DONE,
    });
  });

  it('AC-05-05: check trượt nhiều lần liền vẫn dùng hết số lần sửa, không dừng vì kẹt', async () => {
    expect(await run(flow(check), { test: 3 })).toEqual({ path: 'code✓ test✕ code✓ test✕ code✓ test✕ code✓ test✓', end: DONE });
    expect(await run(flow(check), { test: 9 })).toEqual({ path: Array(6).fill('code✓ test✕').join(' '), end: { state: 'failed', reason: 'step_failed' } });
  });
});
