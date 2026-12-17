// Logic thuần của form `input` (F09 R3, T-09-09): đổi giá trị thô trong ô nhập sang giá trị gửi `input.submit` và kiểm
// trước khi gửi bằng `validateInputValues` của contracts (engine kiểm lại, cùng hàm). Mọi trường bắt buộc; ô bỏ trống
// coi như chưa trả lời, không tự điền giá trị (boolean cũng không chọn sẵn "Không").
import { INPUT_LIMITS, validateInputValues, type InputField, type InputSchemaSpec, type InputValueError, type InputValues } from '@aidev/contracts';

/** Giá trị thô theo tên trường: chuỗi trong ô nhập; boolean là 'true' / 'false'; '' = chưa trả lời. */
export type RawValues = Readonly<Record<string, string>>;

export type FieldErrors = Partial<Record<string, InputValueError>>;

/** Enum ít phương án → nhóm nút chọn (thấy hết phương án); nhiều hơn → danh sách thả xuống. */
export const ENUM_RADIO_MAX = 6;

const INTEGER = /^[+-]?\d+$/;

function toValue(f: InputField, raw: string): string | number | boolean | undefined {
  switch (f.type) {
    case 'enum':
      return raw === '' ? undefined : raw;
    case 'string':
      // Gửi nguyên văn; chuỗi chỉ có khoảng trắng → `empty` (contracts), không cắt nội dung người nhập.
      return raw === '' ? undefined : raw;
    case 'integer': {
      // NFKC: số toàn góc gõ từ IME Nhật ("５", "－３") thành chữ số ASCII; dấu trừ U+2212 ("−3") NFKC không đổi, đổi tay.
      const s = raw.normalize('NFKC').replace(/\u2212/g, '-').trim();
      if (s === '') return undefined;
      // Không nhận "1e3", "0x10", "1.5": chỉ chữ số. Số vượt safe integer → contracts trả `type`.
      return INTEGER.test(s) ? Number(s) : Number.NaN;
    }
    case 'boolean':
      return raw === 'true' ? true : raw === 'false' ? false : undefined;
  }
}

/** Kiểm form: `ok` kèm giá trị đã đổi kiểu, hoặc lỗi theo trường (lỗi đầu tiên của mỗi trường). */
export function checkForm(spec: InputSchemaSpec, raw: RawValues): { ok: true; values: InputValues } | { ok: false; errors: FieldErrors } {
  const values: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(spec)) {
    const v = toValue(f, Object.hasOwn(raw, name) ? (raw[name] ?? '') : '');
    if (v !== undefined) values[name] = v;
  }
  const r = validateInputValues(spec, values);
  if (r.ok) return r;
  const errors: FieldErrors = {};
  for (const e of r.errors) errors[e.field] ??= e.code;
  return { ok: false, errors };
}

/** Độ dài tối đa của ô chuỗi (contracts: `max_length` hoặc trần chung). */
export function stringMax(f: Extract<InputField, { type: 'string' }>): number {
  return f.max_length ?? INPUT_LIMITS.maxString;
}

/** Hiển thị giá trị đã gửi ở thẻ đã trả lời (R8): boolean theo ngôn ngữ, còn lại nguyên văn. */
export function shownValue(v: string | number | boolean, yes: string, no: string): string {
  if (typeof v === 'boolean') return v ? yes : no;
  return String(v);
}
