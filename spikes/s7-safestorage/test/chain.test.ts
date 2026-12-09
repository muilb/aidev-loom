import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  appendEvent, computeHash, computeMac, EMPTY_HEAD, resetKey, rotateKey, rotationProof,
  type ChainHead, type EventRow, type KeyEntry, type Keyring,
} from '../src/chain.ts';
import { createVerifier, verifyChain } from '../src/verify.ts';

const TS = '2026-12-09T00:00:00.000Z';

function ring(active: string, entries: Record<string, Buffer | null>): Keyring {
  const keys = new Map<string, KeyEntry>(Object.entries(entries).map(([id, key]) => [id, { id, key }]));
  return { activeKeyId: active, keys };
}

function build(r: Keyring, n: number, head: ChainHead = EMPTY_HEAD, out: EventRow[] = []): { rows: EventRow[]; head: ChainHead } {
  let h = head;
  for (let i = 0; i < n; i++) {
    const res = appendEvent(h, r, { ts: TS, sessionId: 's1', type: 'session_state', actor: 'system', payload: { i, note: 'thử 日本語' } });
    out.push(res.row);
    h = res.head;
  }
  return { rows: out, head: h };
}

/** Kẻ tấn công không có khoá: sửa dòng rồi tính lại toàn bộ hash (giữ mac cũ). */
function rehashFrom(rows: EventRow[], from: number): void {
  for (let i = from; i < rows.length; i++) {
    const r = rows[i] as EventRow;
    r.hashPrev = i === 0 ? r.hashPrev : (rows[i - 1] as EventRow).hash;
    r.hash = computeHash(r);
  }
}

describe('S7 chuỗi hash + HMAC (02 §10.2, F13)', () => {
  const k1 = randomBytes(32);
  const k2 = randomBytes(32);
  const k3 = randomBytes(32);

  it('chuỗi nguyên vẹn → ok', () => {
    const r = ring('k1', { k1 });
    const { rows } = build(r, 20);
    expect(verifyChain(rows, r)).toMatchObject({ status: 'ok', count: 20, lastId: 20, macUnverified: 0 });
  });

  it('sửa payload không tính lại hash → hash_mismatch', () => {
    const r = ring('k1', { k1 });
    const { rows } = build(r, 10);
    (rows[4] as EventRow).payloadJson = '{"i":999}';
    expect(verifyChain(rows, r)).toMatchObject({ status: 'broken', brokenAt: 5, reason: 'hash_mismatch' });
  });

  it('AC-13-01: sửa payload + tính lại toàn chuỗi hash nhưng không có khoá → mac_mismatch', () => {
    const r = ring('k1', { k1 });
    const { rows } = build(r, 10);
    (rows[4] as EventRow).payloadJson = '{"i":999}';
    rehashFrom(rows, 4);
    expect(verifyChain(rows, r)).toMatchObject({ status: 'broken', brokenAt: 5, reason: 'mac_mismatch' });
  });

  it('xoá một dòng giữa chuỗi → chain_broken', () => {
    const r = ring('k1', { k1 });
    const { rows } = build(r, 10);
    rows.splice(3, 1);
    expect(verifyChain(rows, r)).toMatchObject({ status: 'broken', brokenAt: 5, reason: 'chain_broken' });
  });

  it('AC-13-02: xoá 5 event cuối → truncated nhờ neo', () => {
    const r = ring('k1', { k1 });
    const { rows } = build(r, 20);
    const anchor = { id: 20, hash: (rows[19] as EventRow).hash };
    expect(verifyChain(rows.slice(0, 15), r, [anchor])).toEqual({ status: 'truncated', count: 15, lastId: 15, anchorId: 20 });
    expect(verifyChain(rows, r, [anchor]).status).toBe('ok');
  });

  it('xoay khoá k1 → k2 → k3: verify qua nhiều khoá', () => {
    const r = ring('k3', { k1, k2, k3 });
    let { rows, head } = build(ring('k1', { k1 }), 5);
    let rot = rotateKey(head, r, 'k2', TS);
    rows.push(rot.row);
    ({ rows, head } = build(r, 5, rot.head, rows));
    rot = rotateKey(head, r, 'k3', TS);
    rows.push(rot.row);
    build(r, 5, rot.head, rows);
    expect(rows.map((x) => x.keyId)).toEqual([...Array(6).fill('k1'), ...Array(6).fill('k2'), ...Array(5).fill('k3')]);
    expect(verifyChain(rows, r)).toMatchObject({ status: 'ok', count: 17, keysSeen: ['k1', 'k2', 'k3'] });
  });

  it('key_rotated có proof giả (người chỉ biết khoá cũ) → rotation_invalid', () => {
    const r = ring('k2', { k1, k2 });
    const { rows, head } = build(ring('k1', { k1 }), 3);
    const fake = rotateKey(head, ring('k2', { k1, k2: randomBytes(32) }), 'k2', TS).row;
    rows.push(fake);
    expect(verifyChain(rows, r)).toMatchObject({ status: 'broken', brokenAt: 4, reason: 'rotation_invalid' });
  });

  it('sau khi xoay, event ký bằng khoá cũ → key_mismatch (khoá cũ lộ không nối tiếp chuỗi được)', () => {
    const r = ring('k2', { k1, k2 });
    const { rows, head } = build(ring('k1', { k1 }), 3);
    const rot = rotateKey(head, r, 'k2', TS);
    rows.push(rot.row);
    build(ring('k1', { k1 }), 1, { ...rot.head, keyId: 'k1' }, rows);
    expect(verifyChain(rows, r)).toMatchObject({ status: 'broken', brokenAt: 5, reason: 'key_mismatch' });
  });

  it('key_id lạ → unknown_key', () => {
    const { rows } = build(ring('kx', { kx: randomBytes(32) }), 2);
    expect(verifyChain(rows, ring('k1', { k1 }))).toMatchObject({ status: 'broken', brokenAt: 1, reason: 'unknown_key' });
  });

  it('khoá active mất (DPAPI hỏng): key_reset ký bằng khoá mới; đoạn cũ chỉ kiểm hash, vẫn được MAC sau bảo vệ', () => {
    const { rows, head } = build(ring('k1', { k1 }), 4);
    const after = ring('k2', { k1: null, k2 });
    const reset = resetKey(head, after, 'k2', TS, 'dpapi_decrypt_failed');
    rows.push(reset.row);
    build(after, 3, reset.head, rows);
    expect(verifyChain(rows, after)).toMatchObject({ status: 'ok', count: 8, macUnverified: 4, keysSeen: ['k1', 'k2'] });

    // Sửa đoạn không còn khoá + tính lại hash → dòng key_reset (MAC bằng k2) lộ ra.
    const tampered = rows.map((x) => ({ ...x }));
    (tampered[1] as EventRow).payloadJson = '{"i":42}';
    rehashFrom(tampered, 1);
    expect(verifyChain(tampered, after)).toMatchObject({ status: 'broken', brokenAt: 5, reason: 'mac_mismatch' });
  });

  it('key_reset khi khoá cũ vẫn còn → rotation_invalid (không cho bỏ qua key_rotated)', () => {
    const { rows, head } = build(ring('k1', { k1 }), 2);
    const r = ring('k2', { k1, k2 });
    rows.push(resetKey(head, r, 'k2', TS, 'giả mạo').row);
    expect(verifyChain(rows, r)).toMatchObject({ status: 'broken', brokenAt: 3, reason: 'rotation_invalid' });
  });

  it('verify theo lô 500 (INV-11) cho cùng kết quả với verify một lần — 10 000 event', () => {
    const r = ring('k1', { k1 });
    const { rows } = build(r, 10_000);
    const v = createVerifier(r, [{ id: 10_000, hash: (rows[9_999] as EventRow).hash }]);
    for (let i = 0; i < rows.length; i += 500) v.push(rows.slice(i, i + 500));
    expect(v.finish()).toEqual(verifyChain(rows, r, [{ id: 10_000, hash: (rows[9_999] as EventRow).hash }]));
    expect(v.finish().status).toBe('ok');
  });

  it('proof và mac là HMAC-SHA256 hex 64 ký tự', () => {
    expect(computeMac(k1, 'a'.repeat(64))).toMatch(/^[0-9a-f]{64}$/);
    expect(rotationProof(k2, 'k1', 'k2', 'a'.repeat(64))).toMatch(/^[0-9a-f]{64}$/);
  });
});
