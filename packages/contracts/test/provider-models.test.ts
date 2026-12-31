import { describe, expect, it } from 'vitest';
import { ProviderStatusSchema } from '../src/index.ts';

const status = {
  manifest: {
    id: 'alpha', displayName: 'Alpha', roles: ['assistant'],
    capabilities: { write: false, readScope: 'none', resume: false, slashCommands: false, maxTurns: false, isolationLevels: ['A'] },
    auth: { methods: ['cli-login'], envKeys: [], loginHintKey: 'x' },
  },
  sdkVersion: null, auth: { state: 'ok' }, models: [], modelsError: null,
  turns: { running: 0, waiting: 0, maxConcurrent: 1 }, rateLimitedUntil: null, rateLimited24h: 0,
};

describe('ProviderStatus: danh sách model đã nhớ (F12 R6, T-16-62)', () => {
  const ok = (extra: object) => ProviderStatusSchema.safeParse({ ...status, ...extra }).success;

  it('bản cũ không có hai trường mới vẫn hợp lệ', () => {
    expect(ProviderStatusSchema.safeParse(status).error?.issues ?? []).toEqual([]);
  });

  it('modelsReadAt là mốc giờ hoặc null; modelsPending chỉ nhận true', () => {
    expect(ok({ modelsReadAt: 1_800_000_000_000 })).toBe(true);
    expect(ok({ modelsReadAt: null, modelsPending: true })).toBe(true);
    expect(ok({ modelsReadAt: 'hôm qua' })).toBe(false);
    expect(ok({ modelsPending: false })).toBe(false);
  });
});
