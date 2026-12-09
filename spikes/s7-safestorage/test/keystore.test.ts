import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendEvent, EMPTY_HEAD, rotateKey } from '../src/chain.ts';
import { addKey, exportForEngine, importInEngine, KEY_FILE, loadOrCreate, readKeyFile, type Cipher } from '../src/keystore.ts';
import { verifyChain } from '../src/verify.ts';

/**
 * Giả lập safeStorage async: blob gắn với "user" (DPAPI + `Local State`); user khác hoặc blob hỏng → decrypt ném lỗi.
 * `version` mô phỏng Chromium đổi khoá OSCrypt: blob có tiền tố cũ → `shouldReEncrypt: true`.
 */
function fakeCipher(user: string, available = true, version = 'v10'): Cipher & { encrypted: number } {
  const pad = createHash('sha256').update(user).digest();
  const xor = (b: Buffer): Buffer => Buffer.from(b.map((x, i) => x ^ (pad[i % pad.length] as number)));
  const c = {
    encrypted: 0,
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (s: string) => {
      c.encrypted++;
      return Buffer.concat([Buffer.from(version), pad.subarray(0, 4), xor(Buffer.from(s, 'utf8'))]);
    },
    decryptStringAsync: async (b: Buffer) => {
      if (!/^v\d\d$/.test(b.subarray(0, 3).toString()) || !b.subarray(3, 7).equals(pad.subarray(0, 4))) {
        throw new Error('Error while decrypting the ciphertext');
      }
      return { result: xor(b.subarray(7)).toString('utf8'), shouldReEncrypt: b.subarray(0, 3).toString() !== version };
    },
  };
  return c;
}

const dirs: string[] = [];
function home(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev s7 khoá 日本 '));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('S7 keyring trong <AIDEV_HOME> (safeStorage)', () => {
  it('lần đầu sinh khoá 32 byte; tệp chỉ chứa blob đã mã hoá, không có khoá rõ', async () => {
    const h = home();
    const r = await loadOrCreate(h, fakeCipher('alice'));
    expect(r).toMatchObject({ kind: 'ok', created: true });
    if (r.kind !== 'ok') return;
    const key = r.ring.keys.get(r.ring.activeKeyId)?.key;
    expect(key?.length).toBe(32);
    const raw = fs.readFileSync(path.join(h, KEY_FILE), 'utf8');
    expect(raw).not.toContain(key?.toString('hex'));
    expect(raw).not.toContain(key?.toString('base64'));
  });

  it('mở lại cùng user → cùng khoá', async () => {
    const h = home();
    const a = await loadOrCreate(h, fakeCipher('alice'));
    const b = await loadOrCreate(h, fakeCipher('alice'));
    expect(b).toMatchObject({ kind: 'ok', created: false });
    if (a.kind !== 'ok' || b.kind !== 'ok') return;
    expect(b.ring.keys.get(b.ring.activeKeyId)?.key?.equals(a.ring.keys.get(a.ring.activeKeyId)?.key as Buffer)).toBe(true);
  });

  it('user/máy khác (DPAPI không giải mã được) → active_key_lost, tệp KHÔNG bị ghi đè', async () => {
    const h = home();
    await loadOrCreate(h, fakeCipher('alice'));
    const before = fs.readFileSync(path.join(h, KEY_FILE), 'utf8');
    const r = await loadOrCreate(h, fakeCipher('bob'));
    expect(r.kind).toBe('active_key_lost');
    expect(fs.readFileSync(path.join(h, KEY_FILE), 'utf8')).toBe(before);
  });

  it('safeStorage báo shouldReEncrypt (OSCrypt đổi khoá) → mã hoá lại blob, khoá HMAC giữ nguyên', async () => {
    const h = home();
    const first = await loadOrCreate(h, fakeCipher('alice', true, 'v10'));
    const blobBefore = readKeyFile(h)?.keys[0]?.blob;
    const c = fakeCipher('alice', true, 'v20');
    const r = await loadOrCreate(h, c);
    expect(r).toMatchObject({ kind: 'ok', reEncrypted: 1 });
    expect(readKeyFile(h)?.keys[0]?.blob).not.toBe(blobBefore);
    if (first.kind !== 'ok' || r.kind !== 'ok') return;
    expect(r.ring.keys.get(r.ring.activeKeyId)?.key?.equals(first.ring.keys.get(first.ring.activeKeyId)?.key as Buffer)).toBe(true);
    expect(await loadOrCreate(h, c)).toMatchObject({ kind: 'ok', reEncrypted: 0 });
  });

  it('safeStorage không khả dụng → unavailable, không tạo tệp (không rơi về khoá rõ)', async () => {
    const h = home();
    expect(await loadOrCreate(h, fakeCipher('alice', false))).toEqual({ kind: 'unavailable' });
    expect(fs.existsSync(path.join(h, KEY_FILE))).toBe(false);
  });

  it('xoay khoá: addKey giữ khoá cũ (retiredAt), blob cũ hỏng → degraded nhưng vẫn ký được bằng khoá mới', async () => {
    const h = home();
    const c = fakeCipher('alice');
    const first = await loadOrCreate(h, c);
    if (first.kind !== 'ok') throw new Error('expected ok');
    const oldId = first.ring.activeKeyId;
    const { id: newId } = await addKey(h, c, new Date('2027-01-01T00:00:00Z'));
    const file = readKeyFile(h);
    expect(file?.activeKeyId).toBe(newId);
    expect(file?.keys.find((k) => k.id === oldId)?.retiredAt).toBeDefined();

    const corrupt = { ...file, keys: file?.keys.map((k) => (k.id === oldId ? { ...k, blob: 'AAAA' } : k)) };
    fs.writeFileSync(path.join(h, KEY_FILE), JSON.stringify(corrupt));
    const r = await loadOrCreate(h, c);
    expect(r).toMatchObject({ kind: 'degraded', lost: [oldId] });
  });

  it('main → engine: export/import qua MessagePort (structured clone) rồi ký + xoay + verify', async () => {
    const h = home();
    const c = fakeCipher('alice');
    const first = await loadOrCreate(h, c);
    if (first.kind !== 'ok') throw new Error('expected ok');
    await addKey(h, c);
    const loaded = await loadOrCreate(h, c);
    if (loaded.kind !== 'ok') throw new Error('expected ok');
    const ring = importInEngine(structuredClone(exportForEngine(loaded.ring)));
    const oldId = first.ring.activeKeyId;
    const e1 = appendEvent(EMPTY_HEAD, { ...ring, activeKeyId: oldId }, { ts: 't', sessionId: null, type: 'session_created', actor: 'user', payload: {} });
    const rot = rotateKey(e1.head, ring, ring.activeKeyId, 't');
    const e2 = appendEvent(rot.head, ring, { ts: 't', sessionId: null, type: 'session_state', actor: 'system', payload: {} });
    expect(verifyChain([e1.row, rot.row, e2.row], ring)).toMatchObject({ status: 'ok', count: 3 });
  });
});
