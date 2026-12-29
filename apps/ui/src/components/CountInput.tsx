// Ô nhập số nguyên lớn (F12 R9): lúc không gõ hiện dấu ngăn hàng nghìn theo ngôn ngữ, lúc gõ hiện số liền.
// Bên ngoài luôn nhận chuỗi số liền; số gõ hay dán có dấu ngăn đúng chỗ cũng thành số liền. Chuỗi khác giữ nguyên văn để nơi gọi báo lỗi.
import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { groupDigits, ungroupDigits } from './count-format.ts';

export interface CountInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'inputMode' | 'ref' | 'onFocus' | 'onBlur'> {
  value: string;
  onChange(v: string): void;
}

export function CountInput({ value, onChange, className = 'sh-input', ...rest }: CountInputProps) {
  const { i18n } = useTranslation();
  /** Chữ đang gõ; `null` = ô không có focus. */
  const [typing, setTyping] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const reselect = useRef(false);
  // Đổi chữ trong ô làm mất vùng chọn: vào ô bằng Tab thì chọn lại cả ô, gõ là thay như ô thường.
  useLayoutEffect(() => {
    if (reselect.current) ref.current?.select();
    reselect.current = false;
  }, [typing]);
  return (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode="numeric"
      className={className}
      value={typing ?? groupDigits(value, i18n.language)}
      onFocus={(e) => {
        const { selectionStart, selectionEnd, value: shown } = e.currentTarget;
        reselect.current = shown !== '' && selectionStart === 0 && selectionEnd === shown.length;
        setTyping(value);
      }}
      onBlur={() => setTyping(null)}
      onChange={(e) => {
        // Đổi mà không có focus (tự điền) thì không có `blur` để trả lại dạng có dấu ngăn.
        if (typing !== null) setTyping(e.target.value);
        onChange(ungroupDigits(e.target.value, i18n.language));
      }}
    />
  );
}
