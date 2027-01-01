// @vitest-environment jsdom
// Dòng ghi nhớ tạm dưới hội thoại (F15 R36): bước bị bỏ qua vì sao, ghi nhớ nào không lưu hết.
import type { StepView } from '@aidev/contracts';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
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
  fakeStep('hoc', { run: 2, state: 'passed', attempts: 1, notes: { saved: 1, extra: 2 } }),
  fakeStep('ghi-nho', { run: 3, state: 'skipped', attempts: 1, notes: { off: 'team' } }),
];

function show(lng: 'vi' | 'ja' = 'vi', stepRunId?: string) {
  const engine = createFakeEngine();
  registerFakeTranscript(engine, new Map([[S1, fakeTranscript(S1, 1)]]));
  return renderWithEngine(<ConversationTab sessionId={S1} steps={STEPS} {...(stepRunId === undefined ? {} : { stepRunId })} />, { engine, lng });
}

describe('dòng ghi nhớ tạm ở tab Hội thoại', () => {
  it('nói bước nào bị bỏ qua vì sao, và bỏ mấy ghi nhớ; bước bình thường không có dòng', async () => {
    show();
    expect(await screen.findByText('Bước hoc: đã lưu 1 ghi nhớ tạm, bỏ 2 vì mỗi session chỉ giữ tối đa 3.')).toBeTruthy();
    expect(screen.getByText(/^Bước ghi-nho bị bỏ qua, không lưu ghi nhớ tạm: nhóm đã tắt ghi nhớ tạm/)).toBeTruthy();
    expect(screen.queryByText(/^Bước code/)).toBeNull();
  });

  it('lọc theo bước → chỉ dòng của bước đó; tiếng Nhật', async () => {
    show('ja', fakeId(2, '01R'));
    expect(await screen.findByText(/^ステップ hoc：一時メモを 1 件保存しました/)).toBeTruthy();
    expect(screen.queryByText(/ghi-nho/)).toBeNull();
  });
});
