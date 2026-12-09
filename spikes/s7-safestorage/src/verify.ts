// Spike S7 — xác minh chuỗi theo luồng (F13 R4: theo lô, không tải hết vào bộ nhớ), qua nhiều khoá.
import {
  computeHash, computeMac, GENESIS_HASH, rotationProof, safeEqualHex,
  type EventRow, type Keyring,
} from './chain.ts';

export type BreakReason =
  | 'chain_broken' // hash_prev không khớp hash của dòng trước (xoá/chèn giữa chuỗi)
  | 'hash_mismatch' // nội dung dòng đổi mà không tính lại hash
  | 'mac_mismatch' // tính lại hash nhưng không có khoá HMAC (AC-13-01)
  | 'unknown_key' // key_id không có trong keyring
  | 'key_mismatch' // dòng ký bằng khoá không phải khoá đang hiệu lực của chuỗi
  | 'rotation_invalid' // key_rotated / key_reset sai bằng chứng hoặc không hợp lệ
  | 'anchor_mismatch'; // hash ở neo khác hash trong DB

/** Neo hash đầu chuỗi ghi ra `logs/audit-anchors.log` (F13 R3). */
export interface Anchor {
  id: number;
  hash: string;
}

export type VerifyResult =
  | { status: 'ok'; count: number; lastId: number; macUnverified: number; keysSeen: string[] }
  | { status: 'broken'; count: number; brokenAt: number; reason: BreakReason }
  | { status: 'truncated'; count: number; lastId: number; anchorId: number };

interface State {
  prevHash: string;
  prevId: number;
  activeKeyId: string | null;
  count: number;
  macUnverified: number;
  keysSeen: Set<string>;
}

function parsePayload(row: EventRow): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(row.payloadJson);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Kiểm sự kiện chuyển khoá; trả về khoá hiệu lực mới hoặc null nếu sai. */
function checkKeyEvent(row: EventRow, ring: Keyring, st: State): string | null {
  const p = parsePayload(row);
  if (row.type === 'key_rotated') {
    const to = typeof p['toKeyId'] === 'string' ? p['toKeyId'] : '';
    const newKey = ring.keys.get(to)?.key;
    if (p['fromKeyId'] !== row.keyId || !newKey || typeof p['proof'] !== 'string') return null;
    return safeEqualHex(p['proof'], rotationProof(newKey, row.keyId, to, row.hashPrev)) ? to : null;
  }
  // key_reset: chỉ hợp lệ khi khoá đang hiệu lực đã mất thật (keyring giữ id nhưng không có vật liệu khoá).
  const lost = st.activeKeyId === null ? undefined : ring.keys.get(st.activeKeyId);
  if (!lost || lost.key !== null || p['lostKeyId'] !== st.activeKeyId || p['toKeyId'] !== row.keyId) return null;
  return row.keyId;
}

function checkRow(row: EventRow, ring: Keyring, st: State): BreakReason | null {
  if (row.hashPrev !== st.prevHash || row.id <= st.prevId) return 'chain_broken';
  if (computeHash(row) !== row.hash) return 'hash_mismatch';
  const isReset = row.type === 'key_reset';
  const entry = ring.keys.get(row.keyId);
  if (!entry) return 'unknown_key';
  if (!isReset && st.activeKeyId !== null && row.keyId !== st.activeKeyId) return 'key_mismatch';
  if (entry.key === null) st.macUnverified++;
  else if (!safeEqualHex(row.mac, computeMac(entry.key, row.hash))) return 'mac_mismatch';
  let next = row.keyId;
  if (row.type === 'key_rotated' || isReset) {
    const k = checkKeyEvent(row, ring, st);
    if (k === null) return 'rotation_invalid';
    next = k;
  }
  st.activeKeyId = next;
  st.keysSeen.add(row.keyId);
  return null;
}

/** Bộ xác minh theo luồng: gọi `push` cho từng lô (ví dụ trang 500 dòng, INV-11), rồi `finish`. */
export function createVerifier(ring: Keyring, anchors: readonly Anchor[] = []) {
  const st: State = { prevHash: GENESIS_HASH, prevId: 0, activeKeyId: null, count: 0, macUnverified: 0, keysSeen: new Set() };
  const anchorById = new Map(anchors.map((a) => [a.id, a.hash]));
  let failure: VerifyResult | null = null;
  return {
    push(rows: Iterable<EventRow>): boolean {
      if (failure) return false;
      for (const row of rows) {
        const reason = checkRow(row, ring, st) ?? (anchorById.has(row.id) && anchorById.get(row.id) !== row.hash ? 'anchor_mismatch' : null);
        if (reason) {
          failure = { status: 'broken', count: st.count, brokenAt: row.id, reason };
          return false;
        }
        st.prevHash = row.hash;
        st.prevId = row.id;
        st.count++;
      }
      return true;
    },
    finish(): VerifyResult {
      if (failure) return failure;
      const beyond = anchors.filter((a) => a.id > st.prevId).sort((a, b) => a.id - b.id)[0];
      if (beyond) return { status: 'truncated', count: st.count, lastId: st.prevId, anchorId: beyond.id };
      return { status: 'ok', count: st.count, lastId: st.prevId, macUnverified: st.macUnverified, keysSeen: [...st.keysSeen] };
    },
  };
}

export function verifyChain(rows: Iterable<EventRow>, ring: Keyring, anchors: readonly Anchor[] = []): VerifyResult {
  const v = createVerifier(ring, anchors);
  v.push(rows);
  return v.finish();
}
