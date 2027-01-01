// Mô hình tab Memory sửa được (F12 R3b, F15 R14; T-12-33): nguồn của từng khoá và cách đọc lỗi theo ô từ `project.update`.
import { CONSOLIDATOR_IDS, MEMORY_CORE_WARN_BYTES, RETRIEVAL_STRATEGY_IDS, type ApiError, type MemoryConfigOutput, type ProjectMemorySettings } from '@aidev/contracts';

/** Khoá ghi đè được của memory (`ProjectSettingsV2.memory`). */
export type MemoryKey = keyof ProjectMemorySettings;
export const MEMORY_KEYS: readonly MemoryKey[] = ['enabled', 'level', 'retrieval', 'consolidate', 'holdout'];

/** Nguồn của giá trị hiệu lực: ghi đè trên máy ← `.aidev/memory.yaml` ← mặc định (F15 R14). `enabled` không có trong file. */
export type MemorySource = 'local' | 'file' | 'default';

export function memorySource(cfg: Pick<MemoryConfigOutput, 'project' | 'file'>, key: MemoryKey): MemorySource {
  if (cfg.project[key] !== undefined) return 'local';
  if (key !== 'enabled' && cfg.file.values?.[key] !== undefined) return 'file';
  return 'default';
}

/** Khoá có trong file hợp lệ → bỏ ghi đè thì về giá trị file, không thì về mặc định. */
export const fileHas = (cfg: Pick<MemoryConfigOutput, 'file'>, key: MemoryKey): boolean => key !== 'enabled' && cfg.file.values?.[key] !== undefined;

/** `invalid_input` có `fieldErrors` ở `settings.memory.<key>` (hay khoá con của nó, ví dụ `retrieval.shadow`). */
export function memoryFieldError(err: ApiError | null, key: MemoryKey): boolean {
  const prefix = `settings.memory.${key}`;
  return Object.keys(err?.fieldErrors ?? {}).some((k) => k === prefix || k.startsWith(`${prefix}.`));
}

/** Danh sách chọn: id built-in, cộng giá trị đang dùng nếu file / ghi đè khai id khác (không làm mất giá trị khi mở). */
export function withCurrent(ids: readonly string[], current: string): string[] {
  return ids.includes(current) ? [...ids] : [...ids, current];
}

export const STRATEGY_OPTIONS: readonly string[] = RETRIEVAL_STRATEGY_IDS;
/** Bật hay tắt ghi nhớ tạm (F15 R14): mọi giá trị khác `off` là bật, nên giữ nguyên tên file đang đặt. */
export const notesOptions = (current: string): string[] => [current === 'off' ? CONSOLIDATOR_IDS[0] : current, 'off'];

/** File lõi quá lớn (F15 R1); `bytes: null` = không phải file thường, không cảnh báo cỡ. */
export const coreFileTooLarge = (bytes: number | null): boolean => bytes !== null && bytes > MEMORY_CORE_WARN_BYTES;

/** Holdout nhập tay: số nguyên; ngoài 0–100 để engine trả `invalid_input` theo ô. Không phải số → null. */
export function parseHoldout(text: string): number | null {
  const t = text.trim();
  return /^-?\d{1,4}$/.test(t) ? Number(t) : null;
}
