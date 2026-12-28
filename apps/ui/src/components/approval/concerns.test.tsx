// @vitest-environment jsdom
// T-09-18: kiểu nút Duyệt, dòng lý do (F09 R15) của thẻ duyệt.
import type { FindingView } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { renderWithEngine } from '../../screens/sessions/test-utils.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';
import { FAKE_APPROVAL, fakeCheckStep, fakeFinding, fakePolicyPayload, fakePolicyStep, fakeReviewPayload, registerFakeApproval, type FakeStepRun } from './fake.ts';
import type { ReviewPayload } from './model.ts';

afterEach(cleanup);

const PASS = fakeCheckStep('test', 1, { unit: 'passed' });

function setup(opts: { checks?: FakeStepRun[]; findings?: FindingView[]; payload?: Partial<ReviewPayload>; fail?: 'session.steps' | 'session.findings' } = {}) {
  const engine = createFakeEngine();
  registerFakeApproval(engine, { checks: opts.checks ?? [PASS], findings: opts.findings ?? [] });
  if (opts.fail) engine.handle(opts.fail, () => Promise.reject(new Error('x')));
  const onOpen = vi.fn();
  renderWithEngine(<ApprovalCard approval={FAKE_APPROVAL} payload={fakeReviewPayload(opts.payload)} onOpen={onOpen} />, { engine });
  const approve = () => screen.getByRole('button', { name: 'Duyệt (A)' });
  return { onOpen, approve, decided: () => engine.calls.filter((c) => c.name === 'approval.decide').map((c) => c.input) };
}

const isPrimary = (b: HTMLElement) => b.classList.contains('sh-btn-primary');
const line = () => document.querySelector('.ap-concerns')?.textContent;

describe('Nút Duyệt và dòng lý do (F09 R15)', () => {
  it('AC-09-14: check đạt đúng headSha, không finding lớn mở → Duyệt là nút chính, không có dòng lý do', async () => {
    const { approve } = setup({ findings: [fakeFinding(1, { severity: 'minor' }), fakeFinding(2, { state: 'marked_resolved', markedProbability: 0.9 })] });
    await waitFor(() => expect(isPrimary(approve())).toBe(true));
    expect(line()).toBeUndefined();
    expect(isPrimary(screen.getByRole('button', { name: 'Từ chối (R)' }))).toBe(false);
  });

  it.each([
    ['check trượt', { checks: [fakeCheckStep('test', 1, { unit: 'failed' })] }, 'unit trượt'],
    ['bước lỗi trước khi có kết quả', { checks: [fakeCheckStep('test', 1, {}, { state: 'failed' })] }, 'test trượt'],
    ['vi phạm policy', { checks: [PASS, fakePolicyStep(2)] }, '3 vi phạm policy'],
    ['finding major mở', { findings: [fakeFinding(1), fakeFinding(2, { state: 'reopened' })] }, '2 finding lớn mở'],
    ['finding critical mở', { findings: [fakeFinding(1, { severity: 'critical' })] }, '1 finding nghiêm trọng mở'],
  ])('AC-09-14: %s → Duyệt là nút thường; lý do mở tab Kiểm tra; phím A vẫn duyệt ngay', async (_name, opts, reason) => {
    const user = userEvent.setup();
    const { approve, onOpen, decided } = setup(opts);
    await user.click(await screen.findByRole('button', { name: reason }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'checks' });
    expect(isPrimary(approve())).toBe(false);
    screen.getByRole('region', { name: /ABC-123/ }).focus();
    await user.keyboard('a');
    await waitFor(() => expect(decided()).toEqual([{ approvalId: FAKE_APPROVAL.id, decision: 'approve' }]));
  });

  it('AC-09-14: bấm Duyệt khi có vấn đề → gửi ngay, không hộp xác nhận', async () => {
    const user = userEvent.setup();
    const { approve, decided } = setup({ findings: [fakeFinding(1)] });
    await screen.findByRole('button', { name: '1 finding lớn mở' });
    await user.click(approve());
    await waitFor(() => expect(decided()).toHaveLength(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('AC-09-17, INV-15: chỉ có cảnh báo Jev và base đã tiến → Duyệt vẫn là nút chính', async () => {
    const { approve } = setup({ payload: { scopeDrift: { decisionId: FAKE_APPROVAL.id, probability: 0.95 }, baseStatus: { aheadBy: 2, conflicts: ['a.ts'] } } });
    await waitFor(() => expect(isPrimary(approve())).toBe(true));
    expect(line()).toBeUndefined();
  });

  it('AC-09-17: bỏ qua finding major → hết lý do, Duyệt là nút chính; mở lại → có lại', async () => {
    const user = userEvent.setup();
    const { approve } = setup({ findings: [fakeFinding(1)] });
    await user.click(await screen.findByRole('button', { name: /^Bỏ qua:/ }));
    await user.type(screen.getByRole('textbox', { name: /Lý do bỏ qua/ }), 'false positive: đã kiểm');
    await user.click(screen.getByRole('button', { name: 'Xác nhận bỏ qua' }));
    await waitFor(() => expect(isPrimary(approve())).toBe(true));
    expect(line()).toBeUndefined();
    await user.click(await screen.findByRole('button', { name: /^Mở lại:/ }));
    await screen.findByRole('button', { name: '1 finding lớn mở' });
    expect(isPrimary(approve())).toBe(false);
  });

  it('finding lớn nằm sau trang đầu vẫn tính', async () => {
    setup({ findings: [...Array.from({ length: 500 }, (_, i) => fakeFinding(i, { severity: 'info' })), fakeFinding(501)] });
    expect(await screen.findByRole('button', { name: '1 finding lớn mở' }, { timeout: 4000 })).toBeTruthy();
  });

  it.each(['session.steps', 'session.findings'] as const)('không tải được %s → nút thường, nói rõ chưa biết', async (fail) => {
    const { approve } = setup({ fail });
    await waitFor(() => expect(line()).toContain('Chưa rõ có vấn đề hay không'));
    expect(isPrimary(approve())).toBe(false);
  });

  it('thẻ policy không có dòng lý do', () => {
    const engine = createFakeEngine();
    registerFakeApproval(engine);
    renderWithEngine(<ApprovalCard approval={FAKE_APPROVAL} payload={fakePolicyPayload()} />, { engine });
    expect(line()).toBeUndefined();
    expect(engine.calls).toEqual([]);
  });
});

describe('Kết quả check thành lý do (F09 R15, R16)', () => {
  it('AC-09-15: lint trượt nhưng chạy tiếp, rồi test đạt → lý do chỉ nêu lint', async () => {
    const { approve } = setup({ checks: [fakeCheckStep('lint', 1, { lint: 'failed' }, { state: 'passed' }), fakeCheckStep('test', 2, { unit: 'passed' })] });
    await waitFor(() => expect(line()).toContain('lint trượt'));
    expect(line()).not.toContain('unit');
    expect(isPrimary(approve())).toBe(false);
  });

  it('AC-09-16: check đạt ở commit cũ → Duyệt là nút thường, lý do nêu commit cũ', async () => {
    const { approve } = setup({ checks: [fakeCheckStep('test', 1, { unit: 'passed' }, { sha: 'b'.repeat(40) })] });
    expect(await screen.findByRole('button', { name: 'unit ở commit cũ' })).toBeTruthy();
    expect(isPrimary(approve())).toBe(false);
  });
});
