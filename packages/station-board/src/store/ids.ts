// Mã định danh ULID (02 §2.1) do trạm cấp: 48 bit thời gian rồi 80 bit ngẫu nhiên, Crockford base32. Trạm không import lõi (ADR-019
// §2) nên có hàm riêng; thứ tự thay đổi dựa vào `changes.seq`, không dựa vào mã.
import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newId(now: number): string {
  const time = Array.from({ length: 10 }, (_, i) => ALPHABET[Math.floor(now / 32 ** (9 - i)) % 32]);
  const random = Array.from(randomBytes(16), (b) => ALPHABET[b % 32]);
  return [...time, ...random].join('');
}
