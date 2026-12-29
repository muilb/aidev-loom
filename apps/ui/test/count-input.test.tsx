// @vitest-environment jsdom
// T-12-60: ô số lớn (F12 R9). Lúc không gõ có dấu ngăn hàng nghìn theo ngôn ngữ, lúc gõ là số liền, bên ngoài luôn nhận số liền.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { CountInput } from '../src/components/CountInput.tsx';
import { groupDigits, ungroupDigits } from '../src/components/count-format.ts';
import { createI18n, type Language } from '../src/i18n/i18n.ts';

afterEach(cleanup);

function setup(language: Language, initial = '2000000') {
  const sent: string[] = [];
  let fromOutside: (v: string) => void = () => {};
  function Host() {
    const [value, setValue] = useState(initial);
    fromOutside = setValue;
    return <CountInput aria-label="n" value={value} onChange={(v) => (sent.push(v), setValue(v))} />;
  }
  render(
    <I18nextProvider i18n={createI18n(language)}>
      <Host />
      <button type="button">x</button>
    </I18nextProvider>,
  );
  return { sent, setOutside: (v: string) => act(() => fromOutside(v)), user: userEvent.setup(), box: screen.getByRole<HTMLInputElement>('textbox') };
}

describe('groupDigits, ungroupDigits', () => {
  it.each([
    ['vi', '2000000', '2.000.000'],
    ['ja', '2000000', '2,000,000'],
    ['vi', '240', '240'],
  ])('%s: %s ↔ %s', (language, raw, shown) => {
    expect(groupDigits(raw, language)).toBe(shown);
    expect(ungroupDigits(shown, language)).toBe(raw);
  });

  it.each([
    ['vi', '1.5'],
    ['vi', '3.00.000'],
    ['vi', '3000.000'],
    ['vi', '0.500'],
    ['vi', '3,000,000'],
    ['ja', '3.000.000'],
    ['vi', ''],
    ['vi', 'abc'],
  ])('%s: "%s" không đoán, giữ nguyên để nơi gọi báo lỗi', (language, text) => {
    expect(ungroupDigits(text, language)).toBe(text);
    expect(groupDigits(text, language)).toBe(text);
  });

  it.each([
    ['ja', '２０００', '2000'],
    ['ja', '２，０００，０００', '2000000'],
    ['vi', '２．０００', '2000'],
    ['vi', '007', '007'],
    ['ja', '１．５', '１．５'],
    ['vi', '①', '①'],
    ['vi', '2²', '2²'],
  ])('%s: "%s" → "%s"; số toàn cỡ nhận như số thường, dạng sai giữ nguyên văn', (language, text, raw) => expect(ungroupDigits(text, language)).toBe(raw));

  it('có 0 ở đầu thì hiện đúng thứ form giữ', () => expect(groupDigits('007', 'vi')).toBe('007'));

  it('số quá lớn để đếm đúng thì không định dạng', () => expect(groupDigits('99999999999999999999', 'vi')).toBe('99999999999999999999'));
});

describe('CountInput', () => {
  it.each([
    ['vi', '2.000.000', '3.500.000'],
    ['ja', '2,000,000', '3,500,000'],
  ] as const)('%s: chưa vào ô thì có dấu ngăn, đang gõ thì số liền, rời ô thì có dấu ngăn', async (language, before, after) => {
    const { box, sent, user } = setup(language);
    expect(box.value).toBe(before);
    await user.click(box);
    expect(box.value).toBe('2000000');
    await user.clear(box);
    await user.type(box, '3500000');
    expect(box.value).toBe('3500000');
    await user.tab();
    expect(box.value).toBe(after);
    expect(sent.at(-1)).toBe('3500000');
  });

  it('gõ từng ký tự một số có dấu ngăn: chữ đang gõ không nhảy, gửi ra số liền', async () => {
    const { box, sent, user } = setup('vi');
    await user.clear(box);
    await user.type(box, '3.000.000');
    expect(box.value).toBe('3.000.000');
    expect(sent.at(-1)).toBe('3000000');
  });

  it('dạng sai gửi ra nguyên văn và còn nguyên khi rời ô', async () => {
    const { box, sent, user } = setup('vi');
    await user.clear(box);
    await user.type(box, '1.5');
    await user.tab();
    expect([box.value, sent.at(-1)]).toEqual(['1.5', '1.5']);
  });

  it('đổi giá trị khi ô không có focus (tự điền) → hiện ngay dạng có dấu ngăn, không giữ chữ cũ', () => {
    const { box, sent } = setup('vi');
    fireEvent.change(box, { target: { value: '5000000' } });
    expect([box.value, sent.at(-1)]).toEqual(['5.000.000', '5000000']);
  });

  it('focus rồi chọn cả ô ngay trong cùng một nhịp (công cụ nhập hộ, E2E) → vẫn chọn cả ô, không nối số mới vào số cũ', async () => {
    const { box } = setup('vi');
    await act(async () => {
      box.focus();
      box.select();
    });
    expect(box.value).toMatch(/^\d{5,}$/);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, box.value.length]);
  });

  it('giá trị đổi từ ngoài: chưa gõ gì thì hiện giá trị mới; đang gõ thì giữ chữ, rời ô thì hiện giá trị của form', async () => {
    const { box, setOutside, user } = setup('vi');
    await user.click(box);
    setOutside('3000000');
    expect(box.value).toBe('3000000');
    await user.type(box, '5');
    setOutside('4000000');
    expect(box.value).toBe('30000005');
    await user.tab();
    expect(box.value).toBe('4.000.000');
  });

  it('NFR-09: vào ô bằng Tab thì chọn cả ô, gõ là thay số cũ', async () => {
    const { box, user } = setup('vi');
    await user.tab();
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, '2000000'.length]);
    await user.keyboard('5');
    expect(box.value).toBe('5');
  });
});
