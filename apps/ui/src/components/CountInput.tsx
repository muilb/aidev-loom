// Ô nhập số nguyên lớn (F12 R9): lúc không gõ hiện dấu ngăn hàng nghìn theo ngôn ngữ, lúc gõ hiện số liền.
// Bên ngoài luôn nhận chuỗi số liền; số gõ hay dán có dấu ngăn đúng chỗ cũng thành số liền. Chuỗi khác giữ nguyên văn để nơi gọi báo lỗi.
// Giá trị đổi từ ngoài lúc ô có focus: chưa gõ gì thì ô hiện giá trị mới; đang gõ thì giữ chữ đang gõ, rời ô mới hiện giá trị của form.
import { useState, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { groupDigits, ungroupDigits } from './count-format.ts';

export interface CountInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'inputMode' | 'onFocus' | 'onBlur'> {
  value: string;
  onChange(v: string): void;
}

export function CountInput({ value, onChange, className = 'sh-input', ...rest }: CountInputProps) {
  const { i18n } = useTranslation();
  const [focused, setFocused] = useState(false);
  /** Chữ đang gõ; `null` = chưa gõ gì từ lúc vào ô. */
  const [typing, setTyping] = useState<string | null>(null);
  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      className={className}
      value={typing ?? (focused ? value : groupDigits(value, i18n.language))}
      onFocus={(e) => {
        const box = e.currentTarget;
        const shown = box.value;
        // Đợi nơi gọi focus đặt xong vùng chọn (Tab, hay `select()` rồi `focus()`) rồi mới đổi sang số liền: đổi chữ làm mất
        // vùng chọn, số mới sẽ bị nối vào số cũ. Đang chọn cả ô thì chọn lại, gõ là thay như ô thường.
        queueMicrotask(() => {
          // Đã rời ô, hoặc đã sửa trước khi kịp đổi → giữ nguyên chữ đang có.
          if (document.activeElement !== box || box.value !== shown) return;
          const all = shown !== '' && box.selectionStart === 0 && box.selectionEnd === shown.length;
          flushSync(() => setFocused(true));
          if (all) box.select();
        });
      }}
      onBlur={() => {
        setFocused(false);
        setTyping(null);
      }}
      onChange={(e) => {
        // Đổi mà không có focus (tự điền) thì không có `blur` để trả lại dạng có dấu ngăn.
        if (document.activeElement === e.currentTarget) setTyping(e.target.value);
        onChange(ungroupDigits(e.target.value, i18n.language));
      }}
    />
  );
}
