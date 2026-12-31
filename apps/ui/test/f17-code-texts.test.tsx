// @vitest-environment jsdom
// Mọi mã trong contracts mà màn Bảng việc hiện ra đều có câu ở cả hai ngôn ngữ (F17 R14, R20, R23b). Khoá ghép từ mã nên cổng i18n không
// thấy khi thiếu; người dùng sẽ đọc phải mã thô.
import { CARD_BLOCK_CODES, FROM_BASE_REASONS, WAIT_REASONS } from '@aidev/contracts';
import { cleanup, renderHook } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n, type Language } from '../src/i18n/i18n.ts';
import { useBlockedText } from '../src/screens/board/useBlockedText.ts';

afterEach(cleanup);

/** Không lấy câu của ngôn ngữ kia thay cho câu thiếu, để test thấy được chỗ thiếu. */
function strictI18n(lng: Language) {
  const i18n = createI18n(lng);
  i18n.options.fallbackLng = false;
  return i18n;
}

describe.each(['vi', 'ja'] as const)('câu cho mã của contracts (%s)', (lng) => {
  it('lý do máy đang chờ', () => {
    const i18n = strictI18n(lng);
    expect(WAIT_REASONS.filter((r) => !i18n.exists(`f17:wait.${r}`))).toEqual([]);
  });

  it('lý do làm lại từ branch base', () => {
    const i18n = strictI18n(lng);
    expect(FROM_BASE_REASONS.filter((r) => !i18n.exists(`f17:accept.fromBase.${r}`))).toEqual([]);
  });

  it('lý do thẻ bị chặn; mã lạ thì hiện nguyên', () => {
    const i18n = strictI18n(lng);
    const { result } = renderHook(() => useBlockedText(), { wrapper: ({ children }) => <I18nextProvider i18n={i18n}>{children}</I18nextProvider> });
    expect(CARD_BLOCK_CODES.filter((r) => result.current(r).includes(r))).toEqual([]);
    expect(result.current('ma_la')).toBe('ma_la');
  });
});
