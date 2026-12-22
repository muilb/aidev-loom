// Đường dẫn file xuất (plan F13 Q7): người dùng chọn thư mục, UI ghép tên `aidev-audit-<thời điểm>.jsonl`.

/** `YYYYMMDD-HHmmss` giờ địa phương: hợp lệ trong tên file Windows (không có `:`), sắp theo tên là theo thời gian. */
export function exportFileName(now: Date): string {
  const p = (n: number, len = 2) => String(n).padStart(len, '0');
  const day = `${p(now.getFullYear(), 4)}${p(now.getMonth() + 1)}${p(now.getDate())}`;
  return `aidev-audit-${day}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.jsonl`;
}

/** Thư mục + tên file. Gốc ổ đĩa (`D:\`) đã có dấu phân cách; dùng `/` chỉ khi thư mục viết hoàn toàn bằng `/`. */
export function joinPath(dir: string, name: string): string {
  if (/[\\/]$/.test(dir)) return dir + name;
  return dir + (dir.includes('/') && !dir.includes('\\') ? '/' : '\\') + name;
}
