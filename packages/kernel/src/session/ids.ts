// ULID (02 §2.1): 48 bit thời gian + 80 bit ngẫu nhiên, Crockford base32. Tăng đơn điệu trong cùng mili giây
// để id sinh liên tiếp (step run, lượt) sắp xếp đúng thứ tự tạo.
import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = -1;
let lastRand: number[] = [];

function encodeTime(t: number): string {
  let out = '';
  let n = t;
  for (let i = 0; i < 10; i++) {
    out = ALPHABET[n % 32] + out;
    n = Math.floor(n / 32);
  }
  return out;
}

function freshRandom(): number[] {
  const bytes = randomBytes(16);
  return Array.from({ length: 16 }, (_, i) => (bytes[i] ?? 0) % 32);
}

/** Tăng phần ngẫu nhiên thêm 1 (base32); tràn thì sinh lại (xác suất không đáng kể). */
function increment(r: number[]): number[] {
  const next = [...r];
  for (let i = next.length - 1; i >= 0; i--) {
    const v = (next[i] ?? 0) + 1;
    if (v < 32) {
      next[i] = v;
      return next;
    }
    next[i] = 0;
  }
  return freshRandom();
}

export function newId(now: number = Date.now()): string {
  const t = Math.max(0, Math.floor(now));
  lastRand = t === lastTime ? increment(lastRand) : freshRandom();
  lastTime = t;
  return encodeTime(t) + lastRand.map((v) => ALPHABET[v]).join('');
}
