// Lịch sử yêu cầu của hộp thoại Session mới (F02 R11): `↑` gọi lại yêu cầu gần đây, lưu cục bộ 50 mục.
// Chỉ là tiện ích của người dùng trên máy này → localStorage; mọi lỗi lưu trữ (chế độ riêng tư, quota) bị bỏ qua.

export const HISTORY_KEY = 'aidev.newSession.history';
export const HISTORY_MAX = 50;

export interface HistoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): HistoryStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Mới nhất trước. */
export function loadHistory(storage: HistoryStorage | null = defaultStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(HISTORY_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

/** Thêm lên đầu, bỏ bản trùng, giữ tối đa 50. Trả danh sách mới. */
export function pushHistory(request: string, storage: HistoryStorage | null = defaultStorage()): string[] {
  const text = request.trim();
  const next = text === '' ? loadHistory(storage) : [text, ...loadHistory(storage).filter((x) => x !== text)].slice(0, HISTORY_MAX);
  if (storage) {
    try {
      storage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {
      // bỏ qua: lịch sử chỉ là tiện ích
    }
  }
  return next;
}
