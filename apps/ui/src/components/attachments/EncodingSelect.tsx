// Chọn lại bảng mã khi file chữ đọc ra chữ lỗi (F18 R6).
import { TEXT_ENCODINGS, type TextEncoding } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';

const NAMES: Record<TextEncoding, string> = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE', shift_jis: 'Shift-JIS' };

export function EncodingSelect({ value, onChange }: { value: TextEncoding | null; onChange(v: TextEncoding): void }) {
  const { t } = useTranslation('f18');
  return (
    <label className="att-encoding">
      {t('encoding')}
      <select className="sh-input" value={value ?? ''} onChange={(e) => onChange(e.target.value as TextEncoding)}>
        {value === null && (
          <option value="" disabled>
            {t('chooseEncoding')}
          </option>
        )}
        {TEXT_ENCODINGS.map((e) => (
          <option key={e} value={e}>
            {NAMES[e]}
          </option>
        ))}
      </select>
    </label>
  );
}
