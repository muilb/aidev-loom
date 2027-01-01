// Thông điệp `init` main → engine: `appVersion` (T-16-02, 01 §11: gói chẩn đoán ghi đúng phiên bản app) và ngôn ngữ hệ thống (T-12-03, F12 R13).
import { EngineInitSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { engineInit } from '../src/main/engine-init.ts';

const base = { aidevHome: 'C:\\Users\\a b\\.aidev', isPackaged: true, resourcesPath: 'C:\\Program Files\\aidev\\resources', keyring: null, stationKey: null, systemLanguages: ['ja-JP', 'en-US'] };

describe('T-16-02 — EngineInit.appVersion', () => {
  it('T-16-02: init gửi appVersion = app.getVersion(), hợp lệ theo EngineInitSchema của engine', () => {
    const init = engineInit({ ...base, appVersion: '1.2.3' }, 42);
    expect(init).toMatchObject({ type: 'init', appVersion: '1.2.3', forkedAt: 42, keyring: null });
    expect(EngineInitSchema.parse(init).appVersion).toBe('1.2.3');
  });

  it('T-16-02: appVersion vắng / rỗng / quá 64 ký tự → bỏ trường (engine ghi unknown), init vẫn hợp lệ', () => {
    for (const appVersion of [undefined, '', 'x'.repeat(65)]) {
      const init = engineInit({ ...base, ...(appVersion === undefined ? {} : { appVersion }) }, 1);
      expect('appVersion' in init).toBe(false);
      expect(EngineInitSchema.safeParse(init).success).toBe(true);
    }
  });
});

it('T-12-03, F12 R13: gửi ngôn ngữ của hệ thống theo thứ tự ưu tiên; quá 32 mục thì bỏ phần cuối, init vẫn hợp lệ', () => {
  expect(EngineInitSchema.parse(engineInit(base, 1)).systemLanguages).toEqual(['ja-JP', 'en-US']);
  const many = ['ja-JP', ...Array.from({ length: 40 }, () => 'en-US')];
  expect(EngineInitSchema.parse(engineInit({ ...base, systemLanguages: many }, 1)).systemLanguages).toEqual(many.slice(0, 32));
});
