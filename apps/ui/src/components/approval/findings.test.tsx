// @vitest-environment jsdom
// T-09-17: hộp Bỏ qua / Mở lại finding trên khối checks của thẻ duyệt (F09 R12, F03 R13 / AC-03-12, 02 §10.3).
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { renderWithEngine } from '../../screens/sessions/test-utils.tsx';
import { ApprovalCard, type ApprovalCardProps } from './ApprovalCard.tsx';
import { FAKE_APPROVAL, fakeFinding, fakeReviewPayload, registerFakeApproval, registerFakeFindings } from './fake.ts';
import { findingAction } from './findings.ts';

afterEach(cleanup);

const NOW = Date.parse('2026-12-17T01:12:00.000Z');
const REASON = 'false positive: đã kiểm ở middleware';

function setup(findings = [fakeFinding(1), fakeFinding(2, { state: 'dismissed', note: 'trùng với finding khác' })], props: Partial<ApprovalCardProps> = {}, lng?: 'vi' | 'ja') {
  const engine = createFakeEngine();
  registerFakeApproval(engine);
  const store = registerFakeFindings(engine, findings);
  renderWithEngine(<ApprovalCard approval={FAKE_APPROVAL} payload={fakeReviewPayload()} now={NOW} {...props} />, { engine, ...(lng ? { lng } : {}) });
  const calls = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  // Hộp finding hỏi trang 50; dòng lý do (R15) hỏi riêng chỉ finding còn mở.
  const boxCalls = () => calls('session.findings').filter((c) => (c as { limit: number }).limit === 50);
  return { engine, store, calls, boxCalls };
}

const table = () => screen.findByRole('table', { name: /Findings/ });
const row = async (text: string) => (await screen.findByText(text)).closest('tr') as HTMLElement;

describe('Hộp finding trên thẻ duyệt: danh sách (F09 R12, F03 R13)', () => {
  it('lấy từ session.findings của session, chỉ trạng thái còn mở + dismissed; dismissed gạch, có lý do và nút Mở lại', async () => {
    const { boxCalls } = setup([fakeFinding(1), fakeFinding(2, { state: 'dismissed', note: 'trùng với finding khác' }), fakeFinding(3, { state: 'resolved' })]);
    await table();
    expect(boxCalls()).toEqual([{ sessionId: FAKE_APPROVAL.sessionId, states: ['open', 'reopened', 'marked_resolved', 'dismissed'], limit: 50 }]);
    const open = await row('Thiếu kiểm tra null 1');
    expect(within(open).getByText('src/auth/login.ts:11')).toBeTruthy();
    expect(within(open).getByText('lớn')).toBeTruthy();
    expect(within(open).getByRole('button', { name: 'Bỏ qua: Thiếu kiểm tra null 1' })).toBeTruthy();
    const dismissed = await row('Thiếu kiểm tra null 2');
    expect(screen.getByText('Thiếu kiểm tra null 2').tagName).toBe('S');
    expect(within(dismissed).getByText('Lý do bỏ qua: trùng với finding khác')).toBeTruthy();
    expect(within(dismissed).getByRole('button', { name: 'Mở lại: Thiếu kiểm tra null 2' })).toBeTruthy();
    expect(within(dismissed).queryByRole('button', { name: /^Bỏ qua/ })).toBeNull();
  });

  it('marked_resolved hiện xác suất Jev và vẫn bỏ qua được', async () => {
    setup([fakeFinding(1, { state: 'marked_resolved', markedProbability: 0.91 })]);
    const r = await row('Thiếu kiểm tra null 1');
    expect(within(r).getByText('Jev: đã xử lý (0.91)')).toBeTruthy();
    expect(within(r).getByRole('button', { name: /^Bỏ qua/ })).toBeTruthy();
  });

  it('nút theo trạng thái: resolved / merged_into không có nút (02 §10.3)', () => {
    expect(findingAction('open')).toBe('dismiss');
    expect(findingAction('reopened')).toBe('dismiss');
    expect(findingAction('marked_resolved')).toBe('dismiss');
    expect(findingAction('dismissed')).toBe('reopen');
    expect(findingAction('resolved')).toBeNull();
    expect(findingAction('merged_into')).toBeNull();
  });

  it('không có finding → không có bảng; thẻ đã quyết định (R8) không có hộp và không gọi session.findings', async () => {
    const empty = setup([]);
    await waitFor(() => expect(empty.boxCalls()).toHaveLength(1));
    expect(screen.queryByRole('table')).toBeNull();
    cleanup();
    const decided = setup(undefined, { decided: { decision: 'approve', comment: null } });
    await screen.findByText(/Thay đổi:/);
    expect(decided.calls('session.findings')).toEqual([]);
  });

  it('thẻ không có `checks` trong `show` → không có hộp finding', async () => {
    const { boxCalls } = setup(undefined, { payload: fakeReviewPayload({ show: ['diff'] }) });
    await screen.findByText(/Thay đổi:/);
    expect(boxCalls()).toEqual([]);
  });
});

describe('Hộp finding: Bỏ qua / Mở lại (AC-09-10 UI, AC-03-12)', () => {
  it('AC-09-10 (UI): lý do trống / < 10 ký tự → không gửi; đủ lý do → finding.dismiss (đã trim), dòng gạch + Mở lại', async () => {
    const user = userEvent.setup();
    const { calls, store } = setup([fakeFinding(1)]);
    await user.click(await screen.findByRole('button', { name: 'Bỏ qua: Thiếu kiểm tra null 1' }));
    const box = screen.getByRole('textbox', { name: 'Lý do bỏ qua "Thiếu kiểm tra null 1" (ít nhất 10 ký tự)' });
    await user.click(screen.getByRole('button', { name: 'Xác nhận bỏ qua' }));
    expect(screen.getByRole('alert').textContent).toBe('Lý do cần ít nhất 10 ký tự.');
    await user.type(box, '   ngắn quá  ');
    await user.click(screen.getByRole('button', { name: 'Xác nhận bỏ qua' }));
    expect(screen.getByRole('alert').textContent).toBe('Lý do cần ít nhất 10 ký tự.');
    expect(calls('finding.dismiss')).toEqual([]);
    await user.clear(box);
    await user.type(box, `  ${REASON}  `);
    await user.click(screen.getByRole('button', { name: 'Xác nhận bỏ qua' }));
    await waitFor(() => expect(calls('finding.dismiss')).toEqual([{ findingId: fakeFinding(1).id, reason: REASON }]));
    expect(store.get(fakeFinding(1).id)?.state).toBe('dismissed');
    await screen.findByRole('button', { name: 'Mở lại: Thiếu kiểm tra null 1' });
    expect(screen.getByText('Thiếu kiểm tra null 1').tagName).toBe('S');
    expect(screen.getByText(`Lý do bỏ qua: ${REASON}`)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /Lý do bỏ qua/ })).toBeNull();
  });

  it('Huỷ đóng ô lý do, không gửi', async () => {
    const user = userEvent.setup();
    const { calls } = setup([fakeFinding(1)]);
    await user.click(await screen.findByRole('button', { name: /^Bỏ qua/ }));
    await user.click(screen.getByRole('button', { name: 'Huỷ' }));
    expect(screen.queryByRole('textbox', { name: /Lý do bỏ qua/ })).toBeNull();
    expect(calls('finding.dismiss')).toEqual([]);
  });

  it('AC-03-12: Mở lại → finding.reopen, dòng về "mở lại", không gạch, có lại nút Bỏ qua', async () => {
    const user = userEvent.setup();
    const { calls } = setup();
    await user.click(await screen.findByRole('button', { name: 'Mở lại: Thiếu kiểm tra null 2' }));
    await waitFor(() => expect(calls('finding.reopen')).toEqual([{ findingId: fakeFinding(2).id }]));
    await screen.findByRole('button', { name: 'Bỏ qua: Thiếu kiểm tra null 2' });
    const r = await row('Thiếu kiểm tra null 2');
    expect(within(r).getByText('mở lại')).toBeTruthy();
    expect(screen.getByText('Thiếu kiểm tra null 2').tagName).not.toBe('S');
  });

  it('conflict (finding đã bị mở lại ở nơi khác) → thông báo rõ và tải lại danh sách', async () => {
    const user = userEvent.setup();
    const { boxCalls, store } = setup();
    const reopen = await screen.findByRole('button', { name: 'Mở lại: Thiếu kiểm tra null 2' });
    store.set(fakeFinding(2).id, fakeFinding(2, { state: 'reopened' }));
    await user.click(reopen);
    expect((await screen.findByRole('status')).textContent).toBe('Finding đã đổi trạng thái ở nơi khác; danh sách đã được tải lại.');
    await waitFor(() => expect(boxCalls()).toHaveLength(2));
    await screen.findByRole('button', { name: 'Bỏ qua: Thiếu kiểm tra null 2' });
  });

  it('conflict khi bỏ qua (finding đã bị bỏ qua ở nơi khác) → ô lý do đóng, dòng hiện gạch sau khi tải lại', async () => {
    const user = userEvent.setup();
    const { store } = setup([fakeFinding(1)]);
    await user.click(await screen.findByRole('button', { name: /^Bỏ qua/ }));
    store.set(fakeFinding(1).id, fakeFinding(1, { state: 'dismissed', note: 'bỏ qua ở cửa sổ khác' }));
    await user.type(screen.getByRole('textbox', { name: /Lý do bỏ qua/ }), REASON);
    await user.click(screen.getByRole('button', { name: 'Xác nhận bỏ qua' }));
    expect((await screen.findByRole('status')).textContent).toContain('đã đổi trạng thái ở nơi khác');
    await screen.findByRole('button', { name: 'Mở lại: Thiếu kiểm tra null 1' });
    expect(screen.queryByRole('textbox', { name: /Lý do bỏ qua/ })).toBeNull();
  });

  it('lỗi khác → báo mã lỗi; gõ "a" trong ô lý do không duyệt thẻ (AC-09-07)', async () => {
    const user = userEvent.setup();
    const { engine, calls } = setup([fakeFinding(1)]);
    engine.handle('finding.dismiss', () => {
      throw new Error('boom');
    });
    await user.click(await screen.findByRole('button', { name: /^Bỏ qua/ }));
    await user.type(screen.getByRole('textbox', { name: /Lý do bỏ qua/ }), 'a a a a a a a a');
    expect(calls('approval.decide')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Xác nhận bỏ qua' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Không lưu được thay đổi finding \(\w+\)\.$/);
  });

  it('i18n ja: nhãn hộp finding', async () => {
    setup(undefined, {}, 'ja');
    expect(await screen.findByRole('button', { name: '再オープン: Thiếu kiểm tra null 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '無視: Thiếu kiểm tra null 1' })).toBeTruthy();
    expect(screen.getByText('無視の理由: trùng với finding khác')).toBeTruthy();
  });
});
