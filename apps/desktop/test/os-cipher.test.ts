// T-13-30: AC-13-17, F13 R4b — khoá nhật ký và khoá trạm theo trạng thái kho khoá của hệ điều hành trên Linux.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Cipher, KEY_FILE } from '../src/main/audit-keys.ts';
import { openAuditKeys } from '../src/main/audit.ts';
import { osCipher } from '../src/main/os-cipher.ts';
import { STATION_KEY_FILE, openStationKey } from '../src/main/station-key.ts';

const KEY = `aidst_${'0123456789abcdef'.repeat(4)}`;
const flip = (s: string): string => [...s].reverse().join('');
const homes: string[] = [];
afterEach(() => homes.splice(0).forEach((h) => fs.rmSync(h, { recursive: true, force: true })));

/** Máy Linux giả: `store` là tên kho đang mở, `null` = không có kho hoặc kho đang khoá. */
function machine() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev kho '));
  homes.push(home);
  const state: { store: string | null; sealed: string[] } = { store: 'kho-1', sealed: [] };
  const real: Cipher = {
    isAsyncEncryptionAvailable: async () => true,
    async encryptStringAsync(s) {
      state.sealed.push(s);
      return Buffer.from(state.store === null ? `v10${flip(s)}` : `v11${state.store}|${flip(s)}`);
    },
    async decryptStringAsync(b) {
      const text = b.toString();
      if (text.startsWith('v10')) return { result: flip(text.slice(3)), shouldReEncrypt: false };
      const [store, body] = text.slice(3).split('|');
      if (store !== state.store) throw new Error('không giải mã được');
      return { result: flip(body ?? ''), shouldReEncrypt: false };
    },
  };
  const file = (name: string): string | null => (fs.existsSync(path.join(home, name)) ? fs.readFileSync(path.join(home, name), 'utf8') : null);
  /** Một lần mở app. */
  const open = async (platform: NodeJS.Platform = 'linux') => {
    const opts = { home, cipher: osCipher(real, platform), log: () => undefined };
    return { audit: await openAuditKeys(opts), station: await openStationKey(opts) };
  };
  return { state, real, open, files: () => [file(KEY_FILE), file(STATION_KEY_FILE)] };
}
const NO_STORE = { status: 'no_safe_storage', keyCount: 0, help: 'linux' };

describe('AC-13-17: khoá trên Linux', () => {
  it('có kho khoá → tạo khoá, mở lại app vẫn dùng khoá đó; khoá trạm cũng vậy', async () => {
    const m = machine();
    const first = await m.open();
    expect(first.audit.state()).toMatchObject({ status: 'ok', keyCount: 1 });
    await expect(first.station.save(KEY)).resolves.toEqual({ ok: true });
    const again = await m.open();
    expect(again.audit.currentKeyring()).toEqual(first.audit.currentKeyring());
    expect(again.station.current()).toBe(KEY);
  });

  it('không có kho khoá → no_safe_storage, không có tệp khoá nào, không đưa khoá thật đi mã hoá; cài kho rồi mở lại app → chạy được', async () => {
    const m = machine();
    m.state.store = null;
    const { audit, station } = await m.open();
    expect(audit.state()).toEqual(NO_STORE);
    expect(audit.currentKeyring()).toBeNull();
    await expect(station.save(KEY)).resolves.toEqual({ ok: false, reason: 'no_safe_storage' });
    expect([m.files(), m.state.sealed]).toEqual([[null, null], ['aidev']]);
    m.state.store = 'kho-1';
    const next = await m.open();
    expect(next.audit.state().status).toBe('ok');
    await expect(next.station.save(KEY)).resolves.toEqual({ ok: true });
  });

  it('đang có khoá mà kho mất hoặc đang khoá → no_safe_storage, giữ nguyên tệp khoá; kho dùng lại được → khoá cũ', async () => {
    const m = machine();
    const before = await m.open();
    await before.station.save(KEY);
    const files = m.files();
    m.state.store = null;
    const { audit, station } = await m.open();
    expect(audit.state()).toEqual(NO_STORE);
    await expect(audit.resetKey('tạo lại')).rejects.toMatchObject({ error: { code: 'conflict' } });
    expect(station.current()).toBeNull();
    // Engine thử cất một khoá rồi xin xoá khoá thử.
    await expect(station.save(`aidst_${'f'.repeat(64)}`)).resolves.toEqual({ ok: false, reason: 'no_safe_storage' });
    await station.save(null);
    expect(m.files()).toEqual(files);
    m.state.store = 'kho-1';
    // Mở khoá kho giữa chừng: lần mở app này vẫn báo như cũ, lần sau mới dùng kho.
    await expect(station.save(KEY)).resolves.toEqual({ ok: false, reason: 'no_safe_storage' });
    const after = await m.open();
    expect(after.audit.currentKeyring()).toEqual(before.audit.currentKeyring());
    expect(after.station.current()).toBe(KEY);
  });

  it('kho dùng được nhưng không giải mã được khoá cũ → active_key_lost, giữ nguyên tệp khoá', async () => {
    const m = machine();
    await m.open();
    const files = m.files();
    m.state.store = 'kho-2';
    const { audit } = await m.open();
    expect(audit.state()).toMatchObject({ status: 'active_key_lost', keyCount: 1 });
    expect(audit.state()).not.toHaveProperty('help');
    expect(m.files()).toEqual(files);
  });

  it('kho mất sau khi mở app → không cất khoá, vẫn là no_safe_storage', async () => {
    const m = machine();
    const cipher = osCipher(m.real, 'linux');
    expect(await cipher.isAsyncEncryptionAvailable()).toBe(true);
    m.state.store = null;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev kho '));
    homes.push(home);
    const opts = { home, cipher, log: () => undefined };
    expect((await openAuditKeys(opts)).state()).toEqual(NO_STORE);
    await expect((await openStationKey(opts)).save(KEY)).resolves.toEqual({ ok: false, reason: 'no_safe_storage' });
    expect(fs.readdirSync(home)).toEqual([]);
  });

  it('tệp khoá chưa được kho giữ → mã hoá lại bằng kho, khoá không đổi', async () => {
    const m = machine();
    m.state.store = null;
    const old = await m.open('win32');
    await old.station.save(KEY);
    m.state.store = 'kho-1';
    const { audit, station } = await m.open();
    expect(audit.currentKeyring()).toEqual(old.audit.currentKeyring());
    expect(station.current()).toBe(KEY);
    const blobs = m.files().map((f) => /"blob": "([^"]+)"/.exec(f ?? '')?.[1] ?? '');
    expect(blobs.map((b) => Buffer.from(b, 'base64').toString().slice(0, 3))).toEqual(['v11', 'v11']);
  });

  it('Windows dùng thẳng safeStorage của Electron', () => {
    const { real } = machine();
    expect(osCipher(real, 'win32')).toBe(real);
  });
});
