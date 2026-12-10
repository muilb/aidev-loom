import { describe, expect, it } from 'vitest';
import { EngineInitSchema, EngineStatusSchema, MainControlSchema } from '../src/index.ts';

const KEYRING = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: '0f'.repeat(32) }] };

describe('engine-wire (main ⇄ engine)', () => {
  it('init: đường dẫn Windows có khoảng trắng; keyring null = safeStorage không khả dụng (AC-13-09)', () => {
    const base = { type: 'init', aidevHome: 'C:\\Users\\Lê Bá\\AppData\\Roaming\\aidev', isPackaged: true, resourcesPath: 'C:\\Program Files\\aidev\\resources', forkedAt: 1 };
    expect(EngineInitSchema.safeParse({ ...base, keyring: KEYRING }).success).toBe(true);
    expect(EngineInitSchema.safeParse({ ...base, keyring: null }).success).toBe(true);
    expect(EngineInitSchema.safeParse({ ...base }).success).toBe(false);
    expect(EngineInitSchema.safeParse({ ...base, keyring: null, extra: 1 }).success).toBe(false);
  });

  it('init: systemLanguages từ main, thiếu → [] (F12 R13, plan §3; chưa có AC riêng)', () => {
    const base = { type: 'init', aidevHome: 'C:\\aidev', isPackaged: false, resourcesPath: 'C:\\r', forkedAt: 1, keyring: null };
    expect(EngineInitSchema.parse(base).systemLanguages).toEqual([]);
    expect(EngineInitSchema.parse({ ...base, systemLanguages: ['ja-JP', 'en-US'] }).systemLanguages).toEqual(['ja-JP', 'en-US']);
    expect(EngineInitSchema.safeParse({ ...base, systemLanguages: Array.from({ length: 33 }, () => 'vi-VN') }).success).toBe(false);
    expect(EngineInitSchema.safeParse({ ...base, systemLanguages: [1] }).success).toBe(false);
    expect(EngineInitSchema.safeParse({ ...base, systemLanguages: 'vi-VN' }).success).toBe(false);
  });

  it('điều khiển và trạng thái: confirmReset là lý do tự do (AC-12-42), ready mang trạng thái khoá audit (AC-13-11)', () => {
    expect(MainControlSchema.safeParse({ type: 'keyring', keyring: KEYRING, confirmReset: 'decrypt_failed' }).success).toBe(true);
    expect(MainControlSchema.safeParse({ type: 'keyring', keyring: KEYRING, confirmReset: '  Máy cũ hỏng ổ, mất khoá  ' }).success).toBe(true);
    expect(MainControlSchema.safeParse({ type: 'keyring', keyring: KEYRING, confirmReset: 'x'.repeat(500) }).success).toBe(true);
    expect(MainControlSchema.safeParse({ type: 'keyring', keyring: KEYRING, confirmReset: 'x'.repeat(501) }).success).toBe(false);
    expect(MainControlSchema.safeParse({ type: 'keyring', keyring: KEYRING, confirmReset: '' }).success).toBe(false);
    expect(MainControlSchema.safeParse({ type: 'keyring', keyring: KEYRING, confirmReset: ' \t\n ' }).success).toBe(false);
    expect(MainControlSchema.safeParse({ type: 'shutdown' }).success).toBe(true);
    expect(EngineStatusSchema.safeParse({ type: 'ready', apiVersion: 1, pid: 1, startupMs: 5, audit: 'active_key_lost' }).success).toBe(true);
    expect(EngineStatusSchema.safeParse({ type: 'ready', apiVersion: 2, pid: 1, startupMs: 5, audit: 'ready' }).success).toBe(false);
    expect(EngineStatusSchema.safeParse({ type: 'fatal', code: 'schema_too_new', message: 'x' }).success).toBe(true);
  });
});
