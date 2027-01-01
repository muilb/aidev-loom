// @vitest-environment jsdom
// T-06-70: bước bị bỏ qua vì chưa có agent cho vai trò → một dòng dưới hội thoại, đúng bước đang lọc.
import type { StepView } from '@aidev/contracts';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeStep } from '../fake/steps.ts';
import { fakeId, fakeTranscript, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ConversationTab } from './ConversationTab.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S1 = fakeId(201);
const STEPS: StepView[] = [
  fakeStep('code', { run: 1, state: 'passed', attempts: 1 }),
  fakeStep('docs', { run: 2, state: 'skipped', attempts: 1 }),
  fakeStep('tom-tat', { run: 3, state: 'skipped', attempts: 1, noAgent: 'assistant' }),
];

it.each([
  ['vi', 'Bước tom-tat bị bỏ qua vì chưa có agent cho vai trò assistant.', /^Bước docs/],
  ['ja', '役割 assistant のエージェントがないため、ステップ tom-tat はスキップされました。', /ステップ docs/],
] as const)('%s: nói bước nào, vai trò nào; bước bỏ qua vì điều kiện thì không có dòng; lọc bước khác thì ẩn', async (lng, line, other) => {
  const show = (stepRunId?: string) => {
    const engine = createFakeEngine();
    registerFakeTranscript(engine, new Map([[S1, fakeTranscript(S1, 1)]]));
    return renderWithEngine(<ConversationTab sessionId={S1} steps={STEPS} {...(stepRunId === undefined ? {} : { stepRunId })} />, { engine, lng });
  };
  const all = show();
  expect(await screen.findByText(line)).toBeTruthy();
  expect(screen.queryByText(other)).toBeNull();
  all.unmount();
  show(fakeId(1, '01R'));
  await screen.findAllByText(/./);
  expect(screen.queryByText(line)).toBeNull();
});
