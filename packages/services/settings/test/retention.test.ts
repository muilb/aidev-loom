// T-13-21: nhóm `retention` (F13 R9, plan F13 §5) — mặc định tắt / 90 ngày, lưu được, giá trị sai bị từ chối.
import { DEFAULT_RETENTION_SETTINGS } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultSettings, registerSettingsHandlers } from '../src/index.ts';

let env: KernelEnv;
afterEach(() => env?.close());

describe('service-settings — retention.purgeTranscripts (F13 R9)', () => {
  it('mặc định tắt, 90 ngày; settings.update lưu và đọc lại; days < 7 → invalid_input', async () => {
    expect(defaultSettings(['vi-VN']).retention).toEqual(DEFAULT_RETENTION_SETTINGS);
    env = kernelEnv({});
    registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
    await env.call('settings.update', { retention: { purgeTranscripts: { enabled: true, days: 30 } } });
    expect(await env.call('settings.get', {})).toMatchObject({ retention: { purgeTranscripts: { enabled: true, days: 30 } } });
    await expect(env.call('settings.update', { retention: { purgeTranscripts: { enabled: true, days: 3 } } })).rejects.toMatchObject({
      error: { code: 'invalid_input' },
    });
  });
});
