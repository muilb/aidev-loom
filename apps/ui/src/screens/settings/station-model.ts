// Settings › Trạm (F12 R26; T-17-22): kiểm giá trị đang gõ theo schema của contracts. Thuần.
import { StationAddressSchema } from '@aidev/contracts';


/** Bỏ khoảng trắng và dấu `/` cuối do chép từ trình duyệt; sai dạng → null. */
export function parseAddress(text: string): string | null {
  const r = StationAddressSchema.safeParse(text.trim().replace(/\/+$/, ''));
  return r.success ? r.data : null;
}
