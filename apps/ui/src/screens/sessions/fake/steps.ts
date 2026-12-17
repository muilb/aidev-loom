// Dữ liệu giả của dải bước (F03 R2) cho test / dev trên engine giả; engine thật: `service-views` (T-03-09).
import type { ApiOutput, ApiParsedInput, Id, StepView } from '@aidev/contracts';
import { fakeId } from './transcript.ts';

/** Phần của engine giả cần ở đây (không import `dev/fake-engine.ts`, như `fake/transcript.ts`). */
export interface StepsHandlerHost {
  handle(name: 'session.steps', fn: (input: ApiParsedInput<'session.steps'>) => ApiOutput<'session.steps'>): void;
}

/** Một dòng dải bước; `run` = số thứ tự step run giả (vắng → chưa có step run). */
export function fakeStep(stepId: string, patch: Partial<StepView> & { run?: number } = {}): StepView {
  const { run, ...rest } = patch;
  return { stepId, uses: 'agent', auto: false, state: 'not_started', attempts: 0, durationMs: null, lastStepRunId: run === undefined ? null : fakeId(run, '01R'), loop: null, decision: null, ...rest };
}

/** Workflow `implement` giả: đủ các trạng thái bước, bước `policy` tự động, vòng sửa `↺ 2/3`. */
export function fakeImplementSteps(): StepView[] {
  return [
    fakeStep('plan', { run: 1, state: 'passed', attempts: 1, durationMs: 95_000 }),
    fakeStep('code', { run: 2, state: 'passed', attempts: 2, durationMs: 412_000, loop: { count: 2, max: 3 } }),
    fakeStep('test', { run: 3, uses: 'check', state: 'failed', attempts: 2, durationMs: 31_000 }),
    fakeStep('review', { run: 4, state: 'running', attempts: 1 }),
    fakeStep('docs', { uses: 'agent', state: 'skipped' }),
    fakeStep('policy', { uses: 'policy', auto: true }),
    fakeStep('pr', { uses: 'git.pr' }),
  ];
}

export function registerFakeSteps(engine: StepsHandlerHost, store: Map<Id, StepView[]>): void {
  engine.handle('session.steps', ({ sessionId }) => ({ items: store.get(sessionId) ?? [] }));
}
