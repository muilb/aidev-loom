// @vitest-environment jsdom
// T-09-09: thẻ input (F09 R3): form sinh từ `schema` (enum / string / integer / boolean), không chọn sẵn, kiểm trước khi
// gửi (cùng `validateInputValues` với engine), `input.submit` dạng approval, `conflict` (R9), thẻ đã trả lời (R8).
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { fakeId } from '../../screens/sessions/fake/transcript.ts';
import { renderWithEngine } from '../../screens/sessions/test-utils.tsx';
import { FAKE_APPROVAL, fakeInputPayload, registerFakeInput } from './fake.ts';
import { InputCard, type InputCardProps } from './InputCard.tsx';
import { checkForm } from './inputForm.ts';

afterEach(cleanup);

const NOW = Date.parse('2026-12-17T01:05:00.000Z');
const INPUT_APPROVAL = { ...FAKE_APPROVAL, title: 'Chọn phạm vi test' };

function setup(props: Partial<InputCardProps> = {}, opts: { lng?: 'vi' | 'ja' } = {}) {
  const engine = createFakeEngine();
  const payload = props.payload ?? fakeInputPayload();
  const answered = registerFakeInput(engine, payload);
  const onSubmitted = vi.fn();
  const r = renderWithEngine(<InputCard approval={INPUT_APPROVAL} payload={payload} now={NOW} onSubmitted={onSubmitted} {...props} />, { engine, ...(opts.lng ? { lng: opts.lng } : {}) });
  const submits = () => engine.calls.filter((c) => c.name === 'input.submit').map((c) => c.input);
  const card = screen.getByRole('region');
  return { ...r, engine, answered, onSubmitted, submits, card };
}

const radio = (card: HTMLElement, group: string, name: string) => within(within(card).getByRole('group', { name: group })).getByRole('radio', { name }) as HTMLInputElement;

describe('Thẻ input: form từ schema (R3)', () => {
  it('câu hỏi, số phút chờ, mỗi trường một ô theo kiểu, không trường nào chọn sẵn', () => {
    const { card } = setup();
    expect(within(card).getByRole('heading').textContent).toBe('Cần bạn · Chọn phạm vi test');
    expect(within(card).getByText('chờ 5 phút')).toBeTruthy();
    expect(within(card).getByText('Chạy bộ test nào trước khi mở PR?')).toBeTruthy();
    expect(['smoke', 'full'].map((n) => radio(card, 'Phạm vi', n).checked)).toEqual([false, false]);
    expect(['Có', 'Không'].map((n) => radio(card, 'Chạy song song', n).checked)).toEqual([false, false]);
    const note = within(card).getByLabelText('Ghi chú') as HTMLTextAreaElement;
    expect(note.tagName).toBe('TEXTAREA');
    expect(note.getAttribute('maxlength')).toBe('20');
    const retries = within(card).getByLabelText(/Số lần thử lại/) as HTMLInputElement;
    expect(retries.value).toBe('');
    expect(retries.getAttribute('inputmode')).toBe('numeric');
    expect(within(card).getByText('Số lần thử lại').parentElement?.textContent).toBe('Số lần thử lại (từ 0 đến 5)');
  });

  it('gửi khi còn trống → lỗi từng trường, focus trường lỗi đầu, không gọi engine', async () => {
    const user = userEvent.setup();
    const { card, submits } = setup();
    await user.click(within(card).getByRole('button', { name: 'Gửi' }));
    expect(within(card).getAllByText('Cần trả lời trường này.')).toHaveLength(4);
    await waitFor(() => expect(document.activeElement).toBe(radio(card, 'Phạm vi', 'smoke')));
    expect(radio(card, 'Phạm vi', 'full').getAttribute('aria-invalid')).toBe('true');
    const note = within(card).getByLabelText('Ghi chú');
    expect(document.getElementById(note.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Cần trả lời trường này.');
    expect(submits()).toEqual([]);
  });

  it('số không nguyên / ngoài miền và chuỗi chỉ có khoảng trắng → lỗi đúng trường', async () => {
    const user = userEvent.setup();
    const { card, submits } = setup();
    await user.click(radio(card, 'Phạm vi', 'full'));
    await user.click(radio(card, 'Chạy song song', 'Không'));
    await user.type(within(card).getByLabelText('Ghi chú'), '   ');
    const retries = within(card).getByLabelText(/Số lần thử lại/);
    await user.type(retries, '1.5');
    await user.click(within(card).getByRole('button', { name: 'Gửi' }));
    expect(within(card).getByText('Giá trị không đúng kiểu.')).toBeTruthy();
    expect(within(card).getByText('Cần trả lời trường này.')).toBeTruthy();
    await user.clear(retries);
    await user.type(retries, '9');
    await user.click(within(card).getByRole('button', { name: 'Gửi' }));
    expect(within(card).getByText('Giá trị tối đa là 5.')).toBeTruthy();
    expect(within(card).queryByText('Giá trị không đúng kiểu.')).toBeNull();
    expect(submits()).toEqual([]);
  });

  it('AC-09-06 (UI): đủ và đúng → input.submit {approvalId, values} đúng kiểu, form khoá, báo onSubmitted', async () => {
    const user = userEvent.setup();
    const { card, submits, answered, onSubmitted } = setup();
    await user.click(radio(card, 'Phạm vi', 'full'));
    await user.type(within(card).getByLabelText('Ghi chú'), ' nhanh ');
    await user.type(within(card).getByLabelText(/Số lần thử lại/), '+2');
    await user.click(radio(card, 'Chạy song song', 'Không'));
    await user.click(within(card).getByRole('button', { name: 'Gửi' }));
    const values = { scope: 'full', note: ' nhanh ', retries: 2, parallel: false };
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith(values));
    expect(submits()).toEqual([{ approvalId: FAKE_APPROVAL.id, values }]);
    expect(answered.get(FAKE_APPROVAL.id)).toEqual(values);
    expect((within(card).getByRole('button', { name: 'Gửi' }) as HTMLButtonElement).disabled).toBe(true);
    expect(radio(card, 'Phạm vi', 'smoke').disabled).toBe(true);
  });

  it('R9: đã trả lời ở cửa sổ khác → conflict, form khoá, không báo onSubmitted', async () => {
    const user = userEvent.setup();
    const { card, answered, onSubmitted } = setup({ payload: fakeInputPayload({ schema: { ok: { type: 'boolean' } } }) });
    answered.set(FAKE_APPROVAL.id, { ok: true });
    await user.click(radio(card, 'ok', 'Có'));
    await user.click(within(card).getByRole('button', { name: 'Gửi' }));
    expect((await within(card).findByRole('status')).textContent).toBe('Câu hỏi này đã được trả lời ở nơi khác.');
    expect((within(card).getByRole('button', { name: 'Gửi' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it('lỗi engine khác → báo mã lỗi, form mở để gửi lại', async () => {
    const user = userEvent.setup();
    const { card, engine } = setup({ payload: fakeInputPayload({ schema: { ok: { type: 'boolean' } } }) });
    engine.handle('input.submit', () => {
      throw new Error('mất kết nối');
    });
    await user.click(radio(card, 'ok', 'Có'));
    await user.click(within(card).getByRole('button', { name: 'Gửi' }));
    expect((await within(card).findByRole('alert')).textContent).toMatch(/^Không gửi được câu trả lời \(.+\)\.$/);
    expect((within(card).getByRole('button', { name: 'Gửi' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('AC-09-06 (UI): enum nhiều phương án → danh sách thả xuống có dòng "Chọn", mặc định trống', async () => {
    const user = userEvent.setup();
    const values = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const { card, submits } = setup({ payload: fakeInputPayload({ schema: { pick: { type: 'enum', values } } }) });
    const select = within(card).getByLabelText('pick') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect([...select.options].map((o) => o.textContent)).toEqual(['— Chọn —', ...values]);
    await user.selectOptions(select, 'g');
    await user.click(within(card).getByRole('button', { name: 'Gửi' }));
    await waitFor(() => expect(submits()).toEqual([{ approvalId: FAKE_APPROVAL.id, values: { pick: 'g' } }]));
  });

  it('R8: thẻ đã trả lời chỉ đọc: liệt kê câu trả lời, không form, không số phút chờ', () => {
    const { card } = setup({ submitted: { scope: 'smoke', note: 'x', retries: 0, parallel: true } });
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).queryByText(/chờ \d+ phút/)).toBeNull();
    const rows = [...card.querySelectorAll('.ap-answers div')].map((d) => d.textContent);
    expect(rows).toEqual(['Phạm vismoke', 'Ghi chúx', 'Số lần thử lại0', 'Chạy song songCó']);
  });

  it('đổi sang approval khác cùng chỗ → giá trị đã nhập không mang sang', async () => {
    const user = userEvent.setup();
    const { card, rerender } = setup();
    await user.click(radio(card, 'Phạm vi', 'full'));
    rerender(<InputCard approval={{ ...INPUT_APPROVAL, id: fakeId(9100) }} payload={fakeInputPayload()} now={NOW} />);
    expect(radio(screen.getByRole('region'), 'Phạm vi', 'full').checked).toBe(false);
  });

  it('tiếng Nhật: nhãn nút, Có / Không và lỗi', async () => {
    const user = userEvent.setup();
    const { card } = setup({}, { lng: 'ja' });
    expect(within(card).getByRole('heading').textContent).toBe('要対応 · Chọn phạm vi test');
    expect(radio(card, 'Chạy song song', 'はい')).toBeTruthy();
    await user.click(within(card).getByRole('button', { name: '送信' }));
    expect(within(card).getAllByText('この項目に回答してください。')).toHaveLength(4);
  });
});

describe('checkForm (thuần)', () => {
  const spec = { n: { type: 'integer' as const } };
  it('integer chỉ nhận chữ số (dấu ± cho phép), không nhận 1e3 / 0x10 / số vượt safe integer', () => {
    expect(checkForm(spec, { n: ' -3 ' })).toEqual({ ok: true, values: { n: -3 } });
    for (const raw of ['1e3', '0x10', '1.5', '99999999999999999999']) expect(checkForm(spec, { n: raw })).toEqual({ ok: false, errors: { n: 'type' } });
    expect(checkForm(spec, {})).toEqual({ ok: false, errors: { n: 'missing' } });
  });
  it('số toàn góc từ IME Nhật được chuẩn hoá NFKC: "５" → 5, "－１２" → -12, "　" → missing', () => {
    expect(checkForm(spec, { n: '５' })).toEqual({ ok: true, values: { n: 5 } });
    expect(checkForm(spec, { n: '－１２' })).toEqual({ ok: true, values: { n: -12 } });
    expect(checkForm(spec, { n: '\u221212' })).toEqual({ ok: true, values: { n: -12 } });
    expect(checkForm(spec, { n: '\u3000' })).toEqual({ ok: false, errors: { n: 'missing' } });
  });
  it('boolean chỉ nhận true / false; ô trống = missing', () => {
    const b = { b: { type: 'boolean' as const } };
    expect(checkForm(b, { b: 'false' })).toEqual({ ok: true, values: { b: false } });
    expect(checkForm(b, { b: '' })).toEqual({ ok: false, errors: { b: 'missing' } });
  });
});
