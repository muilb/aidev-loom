// @vitest-environment jsdom
// T-09-08: thẻ duyệt dùng chung (F09 §5): tóm tắt diff / checks, dòng Jev (R10), dòng base (R13), bảng policy
// (F08 R10), nhận xét, các nút, phím A / C / R chỉ khi thẻ focus, `conflict` (R9), thẻ đã quyết định (R8).
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { fakeId } from '../../screens/sessions/fake/transcript.ts';
import { renderWithEngine } from '../../screens/sessions/test-utils.tsx';
import { ApprovalCard, type ApprovalCardProps } from './ApprovalCard.tsx';
import { FAKE_APPROVAL, fakePolicyPayload, fakeReviewPayload, registerFakeApproval } from './fake.ts';

afterEach(cleanup);

const NOW = Date.parse('2026-12-17T01:12:00.000Z');

function setup(props: Partial<ApprovalCardProps> = {}, opts: { moreFiles?: number; lng?: 'vi' | 'ja' } = {}) {
  const engine = createFakeEngine();
  const decided = registerFakeApproval(engine, opts);
  const onOpen = vi.fn();
  const r = renderWithEngine(
    <>
      <button type="button">ngoài thẻ</button>
      <ApprovalCard approval={FAKE_APPROVAL} payload={fakeReviewPayload()} now={NOW} onOpen={onOpen} {...props} />
    </>,
    { engine, ...(opts.lng ? { lng: opts.lng } : {}) },
  );
  const decideCalls = () => engine.calls.filter((c) => c.name === 'approval.decide').map((c) => c.input);
  return { ...r, decided, onOpen, decideCalls, card: screen.getByRole('region', { name: /Duyệt thay đổi ABC-123|ABC-123/ }) };
}

describe('Thẻ duyệt: nội dung (F09 §5)', () => {
  it('tiêu đề, số phút chờ, tóm tắt diff (file nhị phân không cộng dòng) và checks lần mới nhất', async () => {
    const { card } = setup({}, { moreFiles: 1 });
    expect(within(card).getByRole('heading', { name: 'Cần bạn · Duyệt thay đổi ABC-123' })).toBeTruthy();
    expect(within(card).getByText('chờ 12 phút')).toBeTruthy();
    expect(await within(card).findByText('Thay đổi: 4 file (+210 −12)')).toBeTruthy();
    expect((await within(card).findByText(/unit/)).textContent).toContain('unit ✓đạt');
    expect(within(card).getByText(/^lint$/).textContent).toContain('lint ✕không đạt');
  });

  it('nút Xem diff / Xem kiểm tra theo `show`; thẻ plan chỉ có Xem plan và không gọi session.diff', async () => {
    const user = userEvent.setup();
    const { card, onOpen, engine } = setup();
    await user.click(within(card).getByRole('button', { name: 'Xem diff' }));
    await user.click(within(card).getByRole('button', { name: 'Xem kiểm tra' }));
    expect(onOpen.mock.calls).toEqual([[{ kind: 'diff' }], [{ kind: 'checks' }]]);
    cleanup();
    const plan = setup({ payload: fakeReviewPayload({ kind: 'plan', show: ['plan'], headSha: null }) });
    expect(within(plan.card).getByRole('button', { name: 'Xem plan' })).toBeTruthy();
    expect(within(plan.card).queryByRole('button', { name: 'Xem diff' })).toBeNull();
    expect(plan.engine.calls.some((c) => c.name === 'session.diff')).toBe(false);
    expect(engine.calls.some((c) => c.name === 'session.diff')).toBe(true);
  });

  it('AC-09-08 (UI): scope_drift 0.9 → cảnh báo; approval vẫn chờ, các nút không đổi, không có quyết định tự gửi', async () => {
    const { card, decideCalls } = setup({ payload: fakeReviewPayload({ scopeDrift: { decisionId: FAKE_APPROVAL.id, probability: 0.9 } }) });
    expect(card.querySelector('.ap-jev')?.textContent).toBe('Jev: ⚠ Có thể vượt phạm vi task (0.90)');
    const buttons = within(card).getAllByRole('button', { name: /\((A|C|R)\)$/ });
    expect(buttons.map((b) => b.textContent)).toEqual(['Duyệt (A)', 'Yêu cầu sửa (C)', 'Từ chối (R)']);
    expect(buttons.every((b) => !b.hasAttribute('disabled'))).toBe(true);
    await waitFor(() => expect(within(card).getByText('Thay đổi: 3 file (+210 −12)')).toBeTruthy());
    expect(decideCalls()).toEqual([]);
  });

  it('R10: p ≤ 0.3 → "Đúng phạm vi"; 0.3 < p < 0.7 → không có dòng Jev', () => {
    const low = setup({ payload: fakeReviewPayload({ scopeDrift: { decisionId: FAKE_APPROVAL.id, probability: 0.2 } }) });
    expect(low.card.querySelector('.ap-jev')?.textContent).toBe('Jev: Đúng phạm vi (0.20)');
    cleanup();
    const mid = setup({ payload: fakeReviewPayload({ scopeDrift: { decisionId: FAKE_APPROVAL.id, probability: 0.5 } }) });
    expect(mid.card.querySelector('.ap-jev')).toBeNull();
  });

  it('AC-09-09 (UI): Jev tắt (scopeDrift null) → không có dòng Jev, thẻ không gọi API decision nào', async () => {
    const { card, engine } = setup({ payload: fakeReviewPayload({ scopeDrift: null }) });
    await within(card).findByText('Thay đổi: 3 file (+210 −12)');
    expect(card.querySelector('.ap-jev')).toBeNull();
    await waitFor(() => expect(new Set(engine.calls.map((c) => c.name))).toEqual(new Set(['session.diff', 'session.steps', 'session.checks', 'session.findings'])));
  });

  it.each([['vi', 'Jev: Không có gợi ý phạm vi: đọc thay đổi quá 5 giây'], ['ja', 'Jev: 範囲のヒントなし：変更の読み取りが 5 秒を超えました']] as const)('T-09-20 (%s): đọc thay đổi quá hạn → dòng Jev nói vì sao không có gợi ý, các nút vẫn bấm được', (lng, text) => {
    const { card } = setup({ payload: fakeReviewPayload({ scopeDiffLateMs: 5000 }) }, { lng });
    expect(card.querySelector('.ap-jev')?.textContent).toBe(text);
    const buttons = within(card).getAllByRole<HTMLButtonElement>('button', { name: /\((A|C|R)\)$/ });
    expect(buttons.map((b) => b.disabled)).toEqual([false, false, false]);
  });

  it('AC-09-12 (UI): base tiến 2 commit, xung đột a.ts → dòng base kèm a.ts; các nút không đổi', () => {
    const { card } = setup({ payload: fakeReviewPayload({ baseStatus: { aheadBy: 2, conflicts: ['a.ts'] } }) });
    expect(within(card).getByText('Base đã tiến 2 commit · xung đột: a.ts')).toBeTruthy();
    expect(within(card).getAllByRole('button', { name: /\((A|C|R)\)$/ })).toHaveLength(3);
  });

  it('R13: quá 5 file xung đột → 5 tên đầu + "và K file khác"', () => {
    const conflicts = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'];
    const { card } = setup({ payload: fakeReviewPayload({ baseStatus: { aheadBy: 3, conflicts } }) });
    expect(within(card).getByText('Base đã tiến 3 commit · xung đột: a.ts, b.ts, c.ts, d.ts, e.ts, và 2 file khác')).toBeTruthy();
  });

  it('R13 (T-12-77): engine đã bỏ bớt file xung đột (`omitted`) → số "file khác" tính cả phần đó', () => {
    const conflicts = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'];
    const { card } = setup({ payload: fakeReviewPayload({ baseStatus: { aheadBy: 3, conflicts, omitted: 100 } }) });
    expect(within(card).getByText('Base đã tiến 3 commit · xung đột: a.ts, b.ts, c.ts, d.ts, e.ts, và 102 file khác')).toBeTruthy();
  });
});

describe('Thẻ duyệt: quyết định (R2, R9)', () => {
  it('AC-09-07: phím A khi focus không ở thẻ → không duyệt; focus ở thẻ → duyệt', async () => {
    const user = userEvent.setup();
    const { card, decideCalls } = setup();
    screen.getByRole('button', { name: 'ngoài thẻ' }).focus();
    await user.keyboard('a');
    expect(decideCalls()).toEqual([]);
    card.focus();
    await user.keyboard('a');
    await waitFor(() => expect(decideCalls()).toEqual([{ approvalId: FAKE_APPROVAL.id, decision: 'approve' }]));
  });

  it('AC-09-07: gõ chữ "a" / "r" trong ô nhận xét không kích hoạt phím tắt', async () => {
    const user = userEvent.setup();
    const { card, decideCalls } = setup();
    await user.type(within(card).getByRole('textbox', { name: 'Nhận xét' }), 'cần sửa lại phần ra');
    expect(decideCalls()).toEqual([]);
  });

  it('AC-09-02 (UI): Yêu cầu sửa cần nhận xét; có nhận xét → gửi kèm comment (phím C)', async () => {
    const user = userEvent.setup();
    const { card, decideCalls } = setup();
    await user.click(within(card).getByRole('button', { name: 'Yêu cầu sửa (C)' }));
    expect(within(card).getByRole('alert').textContent).toContain('Cần nhận xét cho lựa chọn này.');
    expect(decideCalls()).toEqual([]);
    await user.type(within(card).getByRole('textbox', { name: 'Nhận xét' }), '  Thêm test cho login  ');
    card.focus();
    await user.keyboard('c');
    await waitFor(() => expect(decideCalls()).toEqual([{ approvalId: FAKE_APPROVAL.id, decision: 'request_changes', comment: 'Thêm test cho login' }]));
  });

  it('AC-09-03 (UI): Từ chối gửi `reject` kèm lý do; xong thì các nút khoá', async () => {
    const user = userEvent.setup();
    const onDecided = vi.fn();
    const { card, decideCalls } = setup({ onDecided });
    await user.type(within(card).getByRole('textbox', { name: 'Nhận xét' }), 'Sai hướng');
    await user.click(within(card).getByRole('button', { name: 'Từ chối (R)' }));
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith('reject'));
    expect(decideCalls()).toEqual([{ approvalId: FAKE_APPROVAL.id, decision: 'reject', comment: 'Sai hướng' }]);
    expect(within(card).getByRole('button', { name: 'Duyệt (A)' })).toHaveProperty('disabled', true);
  });

  it('R9: approval đã quyết ở nơi khác → báo "đã có quyết định", khoá nút', async () => {
    const user = userEvent.setup();
    const { card, decided } = setup();
    decided.add(FAKE_APPROVAL.id);
    await user.click(within(card).getByRole('button', { name: 'Duyệt (A)' }));
    expect((await within(card).findByRole('status')).textContent).toContain('Việc này đã có quyết định ở nơi khác.');
    expect(within(card).getByRole('button', { name: 'Từ chối (R)' })).toHaveProperty('disabled', true);
  });

  it('thẻ không có `on_changes` → chỉ Duyệt / Từ chối', () => {
    const { card } = setup({ payload: fakeReviewPayload({ onChanges: null }) });
    expect(within(card).queryByRole('button', { name: 'Yêu cầu sửa (C)' })).toBeNull();
  });

  it('R8: thẻ đã quyết định hiện lại chỉ đọc (không nút, không ô nhận xét)', () => {
    const { card } = setup({ decided: { decision: 'request_changes', comment: 'Thêm test' } });
    expect(within(card).getByText('Đã yêu cầu sửa')).toBeTruthy();
    expect(within(card).getByText(/Nhận xét: Thêm test/)).toBeTruthy();
    expect(within(card).queryByRole('textbox')).toBeNull();
    expect(within(card).queryByRole('button', { name: /Duyệt/ })).toBeNull();
    expect(within(card).queryByText('chờ 12 phút')).toBeNull();
    expect(card.hasAttribute('tabindex')).toBe(false);
  });
});

describe('Thẻ vi phạm policy (F08 R10)', () => {
  it('mỗi vi phạm một dòng; dòng có file mở diff file đó; quy tắc heuristic ghi "có thể sai"', async () => {
    const user = userEvent.setup();
    const { card, onOpen } = setup({ payload: fakePolicyPayload() });
    const rows = within(within(card).getByRole('table', { name: 'Vi phạm policy' })).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[1]?.textContent).toContain('tests.forbid_new_skip (có thể sai)');
    expect(rows[0]?.textContent).not.toContain('có thể sai');
    expect(rows[2]?.textContent).toContain('max_diff_lines—');
    await user.click(within(card).getByRole('button', { name: 'Mở diff của src/auth/login.ts' }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'diff', file: 'src/auth/login.ts' });
  });

  it('Override cần lý do ≥ 10 ký tự; đủ → gửi `override` kèm lý do', async () => {
    const user = userEvent.setup();
    const { card, decideCalls } = setup({ payload: fakePolicyPayload() });
    const reason = within(card).getByRole('textbox', { name: 'Lý do override (ít nhất 10 ký tự)' });
    await user.type(reason, 'ngắn');
    await user.click(within(card).getByRole('button', { name: 'Override' }));
    expect(within(card).getByRole('alert').textContent).toContain('Lý do cần ít nhất 10 ký tự.');
    expect(decideCalls()).toEqual([]);
    await user.type(reason, ' quá, thêm cho đủ');
    await user.click(within(card).getByRole('button', { name: 'Override' }));
    await waitFor(() => expect(decideCalls()).toEqual([{ approvalId: FAKE_APPROVAL.id, decision: 'override', comment: 'ngắn quá, thêm cho đủ' }]));
    expect(within(card).queryByRole('button', { name: /Duyệt/ })).toBeNull();
  });
});

describe('Thẻ duyệt: tiếng Nhật', () => {
  it('nhãn nút theo thuật ngữ (承認, 修正を依頼, 却下)', () => {
    const { container } = setup({}, { lng: 'ja' });
    const names = within(container as HTMLElement).getAllByRole('button', { name: /\((A|C|R)\)$/ }).map((b) => b.textContent);
    expect(names).toEqual(['承認 (A)', '修正を依頼 (C)', '却下 (R)']);
  });
});

describe('Thẻ duyệt: đổi approval, vòng sau, chưa có workspace (review #217)', () => {
  const ROUND2 = { ...FAKE_APPROVAL, id: fakeId(9003) };
  const card = () => screen.getByRole('region', { name: /ABC-123/ });

  it('approval vòng sau cùng session → hỏi lại session.diff / session.checks, không dùng số liệu vòng trước', async () => {
    const { engine, rerender } = setup();
    await within(card()).findByText(/^Thay đổi:/);
    const count = (n: string) => engine.calls.filter((c) => c.name === n).length;
    expect([count('session.diff'), count('session.checks')]).toEqual([1, 1]);
    rerender(
      <>
        <button type="button">ngoài thẻ</button>
        <ApprovalCard approval={ROUND2} payload={fakeReviewPayload()} now={NOW} />
      </>,
    );
    await waitFor(() => expect([count('session.diff'), count('session.checks')]).toEqual([2, 2]));
  });

  it('đổi sang approval khác trên cùng chỗ đặt → nhận xét và trạng thái khoá của approval cũ không mang sang', async () => {
    const user = userEvent.setup();
    const { rerender, decideCalls } = setup();
    await user.type(within(card()).getByRole('textbox', { name: 'Nhận xét' }), 'Sai hướng');
    await user.click(within(card()).getByRole('button', { name: 'Từ chối (R)' }));
    await waitFor(() => expect(within(card()).getByRole('button', { name: 'Duyệt (A)' })).toHaveProperty('disabled', true));
    rerender(
      <>
        <button type="button">ngoài thẻ</button>
        <ApprovalCard approval={ROUND2} payload={fakeReviewPayload()} now={NOW} />
      </>,
    );
    expect(within(card()).getByRole('textbox', { name: 'Nhận xét' })).toHaveProperty('value', '');
    expect(within(card()).getByRole('button', { name: 'Duyệt (A)' })).toHaveProperty('disabled', false);
    card().focus();
    await user.keyboard('a');
    await waitFor(() => expect(decideCalls().at(-1)).toEqual({ approvalId: ROUND2.id, decision: 'approve' }));
  });

  it('headSha null (chưa có workspace) → không gọi session.diff, không có nút Xem diff; checks vẫn hiện', async () => {
    const { engine } = setup({ payload: fakeReviewPayload({ kind: 'plan', show: ['plan', 'diff', 'checks'], headSha: null }) });
    expect(await within(card()).findByText(/unit/)).toBeTruthy();
    expect(within(card()).queryByRole('button', { name: 'Xem diff' })).toBeNull();
    expect(engine.calls.some((c) => c.name === 'session.diff')).toBe(false);
  });

  it('Shift+A không duyệt; ô nhận xét giới hạn theo contracts', async () => {
    const user = userEvent.setup();
    const { decideCalls } = setup();
    card().focus();
    await user.keyboard('{Shift>}A{/Shift}');
    expect(decideCalls()).toEqual([]);
    expect(within(card()).getByRole('textbox', { name: 'Nhận xét' }).getAttribute('maxlength')).toBe('8000');
  });
});
