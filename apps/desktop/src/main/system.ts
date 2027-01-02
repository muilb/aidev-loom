// Hệ điều hành của máy, main hỏi một lần ở đây (01 §3.1, ADR-049); nơi khác trong main nhận từ file này.
export const PLATFORM: NodeJS.Platform = process.platform;

/** Địa chỉ trang kèm `system=linux` để giao diện chọn chữ (T-16-83). Hệ khác giữ nguyên địa chỉ và dùng câu gốc, như bản Windows. */
export function withSystem(url: string, platform: NodeJS.Platform): string {
  if (platform !== 'linux') return url;
  const u = new URL(url);
  u.searchParams.set('system', 'linux');
  return u.href;
}
