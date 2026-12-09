// Xác minh chuỗi event theo lô qua mọi khoá (ADR-007 Quyết định 5). Lõi thuần; lệnh `audit.verify` (chạy nền,
// tiến độ, huỷ — F13 R4) là Phase 2 và dùng lại lõi này. Viết lại từ spike S7 (`verify.ts`).
import { type Db, GENESIS_HASH, MAX_PAGE_LIMIT } from '@aidev/contracts';
import { computeHash, computeMac, type EventRow, type Keyring, parsePayload, rotationProof, safeEqualHex } from './chain.ts';
import type { AuditAnchor } from './event-log.ts';

export type BreakReason =
  | 'chain_broken' // hash_prev không khớp dòng trước (xoá / chèn giữa chuỗi)
  | 'hash_mismatch' // nội dung đổi mà không tính lại hash
  | 'mac_mismatch' // tính lại hash nhưng không có khoá HMAC (AC-13-01)
  | 'unknown_key' // key_id không có trong keyring
  | 'key_mismatch' // ký bằng khoá không phải khoá đang hiệu lực của chuỗi
  | 'rotation_invalid' // key_rotated / key_reset sai bằng chứng
  | 'anchor_mismatch'; // hash ở neo khác hash trong DB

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

/** Kiểm event chuyển khoá; trả khoá hiệu lực mới hoặc null nếu sai. */
function checkKeyEvent(row: EventRow, ring: Keyring, st: State): string | null {
  const p = parsePayload(row.payloadJson);
  if (row.type === 'key_rotated') {
    const to = typeof p['toKeyId'] === 'string' ? p['toKeyId'] : '';
    const newKey = ring.keys.get(to);
    if (p['fromKeyId'] !== row.keyId || !newKey || typeof p['proof'] !== 'string') return null;
    return safeEqualHex(p['proof'], rotationProof(newKey, row.keyId, to, row.hashPrev)) ? to : null;
  }
  // key_reset chỉ hợp lệ khi khoá đang hiệu lực thật sự mất vật liệu (keyring giữ id, key null).
  const lostId = st.activeKeyId;
  if (lostId === null || ring.keys.get(lostId) !== null) return null;
  return p['lostKeyId'] === lostId && p['toKeyId'] === row.keyId ? row.keyId : null;
}

function checkRow(row: EventRow, ring: Keyring, st: State): BreakReason | null {
  if (row.hashPrev !== st.prevHash || row.id <= st.prevId) return 'chain_broken';
  if (computeHash(row) !== row.hash) return 'hash_mismatch';
  const isKeyEvent = row.type === 'key_rotated' || row.type === 'key_reset';
  if (!ring.keys.has(row.keyId)) return 'unknown_key';
  if (row.type !== 'key_reset' && st.activeKeyId !== null && row.keyId !== st.activeKeyId) return 'key_mismatch';
  const key = ring.keys.get(row.keyId);
  if (!key) st.macUnverified++;
  else if (!safeEqualHex(row.mac, computeMac(key, row.hash))) return 'mac_mismatch';
  let next: string | null = row.keyId;
  if (isKeyEvent) next = checkKeyEvent(row, ring, st);
  if (next === null) return 'rotation_invalid';
  st.activeKeyId = next;
  st.keysSeen.add(row.keyId);
  return null;
}

export interface Verifier {
  /** Kiểm một lô (ví dụ trang 500 dòng, INV-11); false = đã gãy, dừng. */
  push(rows: Iterable<EventRow>): boolean;
  finish(): VerifyResult;
}

export function createVerifier(ring: Keyring, anchors: readonly Pick<AuditAnchor, 'id' | 'hash'>[] = []): Verifier {
  const st: State = { prevHash: GENESIS_HASH, prevId: 0, activeKeyId: null, count: 0, macUnverified: 0, keysSeen: new Set() };
  const anchorById = new Map(anchors.map((a) => [a.id, a.hash]));
  let failure: VerifyResult | null = null;
  return {
    push(rows) {
      if (failure) return false;
      for (const row of rows) {
        const anchored = anchorById.get(row.id);
        const reason = checkRow(row, ring, st) ?? (anchored !== undefined && anchored !== row.hash ? 'anchor_mismatch' : null);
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
    finish() {
      if (failure) return failure;
      const beyond = anchors.filter((a) => a.id > st.prevId).sort((a, b) => a.id - b.id)[0];
      if (beyond) return { status: 'truncated', count: st.count, lastId: st.prevId, anchorId: beyond.id };
      return { status: 'ok', count: st.count, lastId: st.prevId, macUnverified: st.macUnverified, keysSeen: [...st.keysSeen] };
    },
  };
}

const PAGE_SQL =
  'SELECT id, ts, session_id AS sessionId, type, actor, payload_json AS payloadJson, key_id AS keyId, ' +
  'hash_prev AS hashPrev, hash, mac FROM events WHERE id > ? ORDER BY id LIMIT ?';

/** Đọc một trang dòng `events` sau `afterId` (limit ≤ 500, INV-11). */
export function readEventRows(db: Db, afterId: number, limit = MAX_PAGE_LIMIT): EventRow[] {
  return db.prepare(PAGE_SQL).all<EventRow>(afterId, Math.min(Math.max(1, limit), MAX_PAGE_LIMIT));
}

/** Xác minh toàn bảng theo trang 500 dòng (không tải hết vào bộ nhớ). */
export function verifyEvents(db: Db, ring: Keyring, anchors: readonly Pick<AuditAnchor, 'id' | 'hash'>[] = []): VerifyResult {
  const v = createVerifier(ring, anchors);
  let after = 0;
  for (;;) {
    const page = readEventRows(db, after);
    if (page.length === 0 || !v.push(page)) break;
    after = page.at(-1)?.id ?? after;
  }
  return v.finish();
}
