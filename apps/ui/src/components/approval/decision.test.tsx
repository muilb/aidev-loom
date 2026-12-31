// @vitest-environment jsdom
// T-09-16: thẻ quyết định lên người (F09 R11, F14 R7, R22): một nút mỗi phương án, xác suất Jev chỉ là gợi ý, không chọn
// sẵn, Enter không gửi hộ, chống bấm đúp, đã trả lời ở nơi khác (F09 R9).
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { fakeId } from '../../screens/sessions/fake/transcript.ts';
import { renderWithEngine } from '../../screens/sessions/test-utils.tsx';
import { DecisionCard, type DecisionCardProps } from './DecisionCard.tsx';
import { FAKE_APPROVAL, fakeDecisionPayload, registerFakeInput } from './fake.ts';

afterEach(cleanup);

const APPROVAL = { ...FAKE_APPROVAL, title: 'Phân loại yêu cầu' };
const NOW = Date.parse('2026-12-17T01:05:00.000Z');

function setup(props: Partial<DecisionCardProps> = {}, lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  const payload = props.payload ?? fakeDecisionPayload();
  const answered = registerFakeInput(engine, payload);
  const onSubmitted = vi.fn();
  const ui = (p: Partial<DecisionCardProps> = {}) => <DecisionCard approval={APPROVAL} payload={payload} now={NOW} onSubmitted={onSubmitted} {...props} {...p} />;
  const r = renderWithEngine(ui(), { engine, lng });
  const submits = () => engine.calls.filter((c) => c.name === 'input.submit').map((c) => c.input);
  const card = screen.getByRole('region');
  return { ...r, ui, engine, answered, onSubmitted, submits, card, user: userEvent.setup() };
}

const buttons = (card: HTMLElement) => within(card).getAllByRole('button');
const button = (card: HTMLElement, name: string) => within(card).getByRole('button', { name });
const describedBy = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? null;

describe('Thẻ quyết định lên người (F09 R11)', () => {
  it('một nút mỗi phương án theo thứ tự payload, xác suất Jev bên cạnh, không nút nào được chọn sẵn hay nhận focus', () => {
    const { card } = setup();
    expect(within(card).getByRole('heading').textContent).toBe('Cần bạn · Phân loại yêu cầu');
    expect(within(card).getByText('chờ 5 phút')).toBeTruthy();
    expect(within(card).getByText('Yêu cầu này thuộc loại nào?')).toBeTruthy();
    expect(buttons(card).map((b) => [b.textContent, describedBy(b)])).toEqual([
      ['bugfix', 'Jev: 0.31'],
      ['feature', 'Jev: 0.62'],
      ['other', 'Jev: 0.07'],
    ]);
    expect([...card.querySelectorAll<HTMLElement>('.ap-prob-bar > span')].map((s) => s.style.inlineSize)).toEqual(['31%', '62%', '7%']);
    expect(card.querySelector('[aria-pressed], [aria-checked], [aria-current], [autofocus]')).toBeNull();
    expect(buttons(card).every((b) => b.className === 'sh-btn' && b.getAttribute('type') === 'button')).toBe(true);
    expect(card.contains(document.activeElement)).toBe(false);
  });

  it('F14 R22: probability null (shadow, không có Jev) → không thanh, không số, không câu nhắc về Jev', () => {
    const { card } = setup({ payload: fakeDecisionPayload({ options: [{ label: 'yes', probability: null }, { label: 'no', probability: null }] }) });
    expect(buttons(card).map((b) => [b.textContent, b.getAttribute('aria-describedby')])).toEqual([['yes', null], ['no', null]]);
    expect(card.querySelector('.ap-prob')).toBeNull();
    expect(card.textContent).not.toMatch(/Jev|\d\.\d/);
  });

  it('xác suất 0 vẫn hiện (khác với không có)', () => {
    const { card } = setup({ payload: fakeDecisionPayload({ options: [{ label: 'a', probability: 0 }, { label: 'b', probability: 1 }] }) });
    expect(buttons(card).map(describedBy)).toEqual(['Jev: 0.00', 'Jev: 1.00']);
  });

  it('F14 R7: bấm một phương án → input.submit {choice}, báo nhãn đã chọn, khoá các nút', async () => {
    const { card, submits, answered, onSubmitted, user } = setup();
    await user.click(button(card, 'bugfix'));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith('bugfix'));
    expect(submits()).toEqual([{ approvalId: APPROVAL.id, values: { choice: 'bugfix' } }]);
    expect(answered.get(APPROVAL.id)).toEqual({ choice: 'bugfix' });
    expect((await within(card).findByRole('status')).textContent).toBe('Đã gửi lựa chọn.');
    expect(buttons(card).every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    await user.click(button(card, 'feature'));
    expect(submits()).toHaveLength(1);
  });

  it('Enter / Space khi focus ở thẻ không gửi hộ; phải tới đúng nút', async () => {
    const { card, submits, user } = setup();
    card.focus();
    await user.keyboard('{Enter} ');
    expect(submits()).toEqual([]);
    await user.tab();
    expect(document.activeElement).toBe(button(card, 'bugfix'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(submits()).toHaveLength(1));
  });

  it('bấm đúp / bấm hai nút liền nhau → chỉ gửi lần đầu', async () => {
    const { card, submits, onSubmitted } = setup();
    // Cùng một nhịp, trước khi React kịp khoá nút.
    fireEvent.click(button(card, 'bugfix'));
    fireEvent.click(button(card, 'feature'));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalled());
    expect(submits()).toEqual([{ approvalId: APPROVAL.id, values: { choice: 'bugfix' } }]);
  });

  it('cú bấm thứ hai của lần bấm đúp rơi vào thẻ kế tiếp → không trả lời thay; thẻ kế tiếp vẫn bấm được', async () => {
    const env = setup();
    await env.user.click(button(env.card, 'bugfix'));
    await waitFor(() => expect(env.onSubmitted).toHaveBeenCalled());
    const next = { ...APPROVAL, id: fakeId(9010) };
    env.rerender(env.ui({ approval: next }));
    fireEvent.click(button(env.card, 'bugfix'), { detail: 2 });
    expect(env.submits()).toHaveLength(1);
    fireEvent.click(button(env.card, 'feature'), { detail: 1 });
    await waitFor(() => expect(env.submits()).toHaveLength(2));
    expect(env.submits()[1]).toEqual({ approvalId: next.id, values: { choice: 'feature' } });
  });

  it('F09 R9: đã trả lời ở nơi khác → báo rõ, khoá nút, không báo onSubmitted', async () => {
    const { card, answered, onSubmitted, submits, user } = setup();
    answered.set(APPROVAL.id, { choice: 'other' });
    await user.click(button(card, 'feature'));
    expect((await within(card).findByRole('status')).textContent).toBe('Câu hỏi này đã được trả lời ở nơi khác.');
    await user.click(button(card, 'bugfix'));
    expect(submits()).toHaveLength(1);
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it('lỗi khác → báo mã lỗi, gửi lại được', async () => {
    const { card, engine, submits, user } = setup();
    engine.handle('input.submit', () => {
      throw new Error('mất kết nối');
    });
    await user.click(button(card, 'feature'));
    expect((await within(card).findByRole('alert')).textContent).toMatch(/^Không gửi được câu trả lời \(.+\)\.$/);
    await user.click(button(card, 'feature'));
    await waitFor(() => expect(submits()).toHaveLength(2));
  });

  it('câu hỏi, tiêu đề, nhãn là văn bản: không dựng HTML / markdown, ký tự vô hình hiện ra', () => {
    const { card } = setup({
      approval: { ...APPROVAL, title: 'Loại\u200b' },
      payload: fakeDecisionPayload({ question: '<b>Chọn</b> **feature**\u202e nhé\ndòng 2', options: [{ label: 'a\u2060b', probability: null }, { label: '<i>x</i>', probability: null }] }),
    });
    expect(card.querySelector('.ap-question')?.textContent).toBe('<b>Chọn</b> **feature**⟨U+202E⟩ nhé\ndòng 2');
    expect(card.querySelector('b, i, strong')).toBeNull();
    expect(buttons(card).map((b) => b.textContent)).toEqual(['a⟨U+2060⟩b', '<i>x</i>']);
    expect(within(card).getByRole('heading').textContent).toBe('Cần bạn · Loại⟨U+200B⟩');
  });

  it('F09 R8: đã chọn → thẻ chỉ đọc, không nút, không số phút chờ', () => {
    const { card } = setup({ submitted: 'feature' });
    expect(within(card).getByText('Đã chọn: feature')).toBeTruthy();
    expect(within(card).queryByRole('button')).toBeNull();
    expect(card.textContent).not.toContain('chờ');
  });

  it('tiếng Nhật', () => {
    const { card } = setup({}, 'ja');
    expect(within(card).getByRole('list', { name: '選択肢' })).toBeTruthy();
    expect(within(card).getByText('横の数値は Jev が示した確率で、参考情報です。')).toBeTruthy();
  });
});
