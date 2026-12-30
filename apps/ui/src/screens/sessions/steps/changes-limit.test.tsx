// @vitest-environment jsdom
// T-09-19: hết lượt "Yêu cầu sửa" (F09 R2) thì màn session nói rõ vì sao dừng và đi tiếp thế nào.
import type { SessionDetail, StepView } from '@aidev/contracts';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeStep, registerFakeSteps } from '../fake/steps.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const APPROVE = fakeStep('approve', { run: 2, uses: 'approval', state: 'failed', attempts: 4 });
const STEPS = [fakeStep('code', { run: 1, state: 'passed', attempts: 4 }), APPROVE];

async function show(over: Partial<SessionDetail> = {}, steps: StepView[] = STEPS) {
  const s: SessionDetail = { ...fakeSession({ n: 1, state: 'failed' }), stateReason: 'step_failed', resumable: true, currentStepId: 'approve', ...over };
  const engine = createFakeEngine();
  engine.handle('session.get', () => s);
  registerFakeSteps(engine, new Map([[s.id, steps]]));
  registerFakeTranscript(engine, new Map([[s.id, []]]));
  renderWithEngine(<SessionView sessionId={s.id} />, { engine });
  await screen.findByRole('navigation', { name: 'Dải bước' });
}
const panel = () => screen.queryByRole('region', { name: 'Đã hết lượt yêu cầu sửa ở bước "approve"' });

it('hết lượt → nói nhận xét cuối chưa tới agent và hai cách đi tiếp', async () => {
  await show();
  const p = within(panel() as HTMLElement);
  p.getByText('Session đã dừng. Nhận xét vừa gửi chưa tới agent.');
  p.getByText('Để đi tiếp, bấm "Chạy tiếp…" rồi chọn một cách:');
  expect(p.getAllByRole('listitem').map((x) => x.textContent)).toEqual([
    'Duyệt bản hiện tại: giữ bước đang dở, thẻ duyệt sẽ hiện lại.',
    'Cho agent sửa tiếp: chọn bước agent phía trước và viết nhận xét vào ô "Ghi chú".',
  ]);
});

it('không chạy tiếp được → chỉ báo vì sao dừng', async () => {
  await show({ resumable: false });
  expect(within(panel() as HTMLElement).queryAllByRole('listitem')).toEqual([]);
});

it.each<[string, Partial<SessionDetail>, StepView[]]>([
  ['bị từ chối', { stateReason: 'approval_rejected' }, STEPS],
  ['bước check trượt', { currentStepId: 'test' }, [...STEPS.slice(0, 1), fakeStep('test', { run: 2, uses: 'check', state: 'failed', attempts: 1 })]],
  ['đang chờ duyệt lại', { state: 'waiting', stateReason: null, waitingFor: 'approval' }, STEPS],
])('%s → không hiện', async (_, over, steps) => {
  await show(over, steps);
  expect(panel()).toBeNull();
});
