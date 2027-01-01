// T-10-52 (F10 R6e, AC-10-67): mọi khoá app đang dùng phải bị từ chối ở `pr.env`. Thêm provider hay khoá mới mà quên danh sách ở
// `contracts/pr-config.ts` thì test này đỏ.
import { DEFAULT_DECISION_KEY_ENV, PrConfigSchema } from '@aidev/contracts';
import * as jev from '@aidev/decision-jev';
import { describe, expect, it } from 'vitest';
import { createProviders } from '../src/index.ts';

/** Mọi profile mà gói Jev xuất ra. */
const jevKeys = Object.values(jev).flatMap((v) => (typeof v === 'object' && 'envKey' in v ? [v.envKey] : []));
const registry = await createProviders({ e2e: false, resourcesPath: '', isPackaged: false });

describe('pr.env không nhận khoá của app', () => {
  const keys = [...new Set([...registry.manifests().flatMap((m) => m.auth.envKeys), ...jevKeys, DEFAULT_DECISION_KEY_ENV])];

  it('danh sách khoá đọc được, có khoá của từng hãng', () => {
    for (const re of [/^(ANTHROPIC|CLAUDE)_/, /^(OPENAI|CODEX)_/, /^TYPESAFE_/, /^AIMLAPI_/]) expect(keys.some((k) => re.test(k)), String(re)).toBe(true);
  });

  it.each(keys)('%s, viết hoa hay thường → sai schema, lỗi nêu tên', (name) => {
    for (const n of [name, name.toLowerCase()]) {
      expect(PrConfigSchema.safeParse({ create: ['glab'], env: [n] }).error?.issues[0]?.message).toContain(n);
    }
  });
});
