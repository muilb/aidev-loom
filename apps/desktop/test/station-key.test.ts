// T-17-15 (F17 R31): `station-key.json` bằng safeStorage. Cipher giả đảo ngược chuỗi, nên khoá rõ lộ ra tệp là thấy ngay.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Cipher } from '../src/main/audit-keys.ts';
import { STATION_KEY_FILE, openStationKey } from '../src/main/station-key.ts';

const KEY = `aidst_${'0123456789abcdef'.repeat(4)}`;
const flip = (s: string): string => [...s].reverse().join('');

const homes: string[] = [];
afterEach(() => homes.splice(0).forEach((h) => fs.rmSync(h, { recursive: true, force: true })));

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev trạm '));
  homes.push(dir);
  const logs: unknown[] = [];
  const state = { available: true, broken: false, reEncrypt: false, encrypted: 0, logBroken: false };
  const cipher: Cipher = {
    isAsyncEncryptionAvailable: async () => state.available,
    encryptStringAsync: async (s) => (state.encrypted++, Buffer.from(flip(s))),
    async decryptStringAsync(b) {
      if (state.broken) throw new Error(`không giải mã được ${KEY}`);
      return { result: flip(b.toString()), shouldReEncrypt: state.reEncrypt };
    },
  };
  const log = (e: string, d?: unknown): void => {
    if (state.logBroken) throw new Error('đầy đĩa');
    logs.push([e, d]);
  };
  return { file: path.join(dir, STATION_KEY_FILE), state, logs, open: () => openStationKey({ home: dir, cipher, log }) };
}

describe('T-17-15 — cất khoá trạm (F17 R31, AC-17-16)', () => {
  it('cất rồi mở lại app: còn khoá; tệp và log không có khoá rõ', async () => {
    const s = setup();
    const store = await s.open();
    expect(store.current()).toBeNull();
    await expect(store.save(KEY)).resolves.toEqual({ ok: true });
    expect(store.current()).toBe(KEY);
    // safeStorage đòi mã hoá lại → ghi lại đúng một lần, khoá không đổi.
    s.state.reEncrypt = true;
    expect((await s.open()).current()).toBe(KEY);
    expect(s.state.encrypted).toBe(2);
    expect(fs.readFileSync(s.file, 'utf8') + JSON.stringify(s.logs)).not.toContain(KEY);
  });

  it('xoá: mở lại app không còn khoá, kể cả khi còn bản `.prev` của lần ghi dở', async () => {
    const s = setup();
    const store = await s.open();
    await store.save(KEY);
    fs.copyFileSync(s.file, `${s.file}.prev`);
    await expect(store.save(null)).resolves.toEqual({ ok: true });
    expect(store.current()).toBeNull();
    expect((await s.open()).current()).toBeNull();
    // Gọi liền nhau → làm đúng thứ tự.
    await Promise.all([store.save(KEY), store.save(null)]);
    expect([store.current(), fs.existsSync(s.file)]).toEqual([null, false]);
  });

  it('không có safeStorage → báo đúng lý do, không ghi tệp', async () => {
    const s = setup();
    s.state.available = false;
    const store = await s.open();
    await expect(store.save(KEY)).resolves.toEqual({ ok: false, reason: 'no_safe_storage' });
    expect([store.current(), fs.existsSync(s.file)]).toEqual([null, false]);
  });

  it('ghi log hỏng → vẫn cất và xoá được', async () => {
    const s = setup();
    const store = await s.open();
    s.state.logBroken = true;
    await expect(store.save(KEY)).resolves.toEqual({ ok: true });
    await expect(store.save(null)).resolves.toEqual({ ok: true });
    expect((s.state.logBroken = false, await s.open()).current()).toBeNull();
  });

  it('không ghi được tệp → write_failed, giữ nguyên khoá cũ', async () => {
    const s = setup();
    const store = await s.open();
    await store.save(KEY);
    fs.mkdirSync(`${s.file}.${process.pid}.tmp`);
    await expect(store.save(`aidst_${'f'.repeat(64)}`)).resolves.toEqual({ ok: false, reason: 'write_failed' });
    expect([store.current(), (await s.open()).current()]).toEqual([KEY, KEY]);
  });

  it('không giải mã được hoặc tệp hỏng → coi như chưa nối, cất khoá mới được; log không lộ khoá', async () => {
    const s = setup();
    await (await s.open()).save(KEY);
    s.state.broken = true;
    expect((await s.open()).current()).toBeNull();
    s.state.broken = false;
    fs.writeFileSync(s.file, '{hỏng');
    const store = await s.open();
    expect(store.current()).toBeNull();
    expect(JSON.stringify(s.logs)).not.toContain(KEY);
    await expect(store.save(KEY)).resolves.toEqual({ ok: true });
  });
});
