// @vitest-environment jsdom
// T-09-18: thẻ duyệt hiện kết quả check của từng bước, đối chiếu commit (F09 R16).
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { fakeStep } from '../../screens/sessions/fake/steps.ts';
import { renderWithEngine } from '../../screens/sessions/test-utils.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';
import { FAKE_APPROVAL, fakeCheckStep, fakeReviewPayload, registerFakeApproval, type FakeStepRun } from './fake.ts';
import { finishedCheckSteps } from './model.ts';

afterEach(cleanup);

async function summary(checks: FakeStepRun[], headSha: string | null = 'a'.repeat(40)) {
  const engine = createFakeEngine();
  registerFakeApproval(engine, { checks });
  renderWithEngine(<ApprovalCard approval={FAKE_APPROVAL} payload={fakeReviewPayload({ headSha })} />, { engine });
  return (await screen.findByText(/^Kiểm tra:/)).textContent;
}
const stale = fakeCheckStep('test', 1, { unit: 'passed' }, { sha: 'b'.repeat(40) });

describe('Kết quả check trên thẻ (F09 R16)', () => {
  it('AC-09-15: lint trượt nhưng workflow chạy tiếp, rồi test đạt → thẻ hiện cả hai', async () => {
    const checks = [fakeCheckStep('lint', 1, { lint: 'failed' }, { state: 'passed' }), fakeCheckStep('test', 2, { unit: 'passed' })];
    expect(await summary(checks)).toBe('Kiểm tra: lint ✕không đạtunit ✓đạt');
  });

  it('AC-09-16: check đạt ở commit cũ → không ✓, ghi cả hai commit', async () => {
    const text = await summary([stale]);
    expect(text).not.toContain('✓');
    expect(text).toContain('Kết quả của bước test ở commit bbbbbbb, thay đổi đang duyệt ở commit aaaaaaa.');
  });

  it('chưa có workspace (headSha null) → không so commit', async () => {
    expect(await summary([stale], null)).toBe('Kiểm tra: unit ✓đạt');
  });

  it('bước lỗi trước khi có kết quả → vẫn hiện là không đạt, mang tên bước', async () => {
    expect(await summary([fakeCheckStep('test', 1, {}, { state: 'failed' })])).toBe('Kiểm tra: test ✕không đạt');
  });

  it('chỉ lấy bước check / policy đã chạy xong', () => {
    const steps = [fakeStep('code', { run: 1, state: 'passed' }), fakeStep('lint', { uses: 'check', state: 'skipped' }), fakeStep('e2e', { uses: 'check' }), fakeStep('slow', { run: 2, uses: 'check', state: 'running' }), fakeStep('test', { run: 3, uses: 'check', state: 'failed' })];
    expect(finishedCheckSteps(steps).map((s) => s.step.stepId)).toEqual(['test']);
  });
});
