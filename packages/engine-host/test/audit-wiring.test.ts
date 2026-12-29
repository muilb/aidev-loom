// Nối dây service-audit (T-13-01, F13 R4 nền job): engine-host đăng ký `audit.cancel` + bộ chạy job, dừng job khi tắt.
import { randomBytes } from 'node:crypto';
import type { AuditKeyring } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, handlerRegistrars, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

describe('engine-host nối dây service-audit (T-13-01)', () => {
  it('F13 R4: engine có audit.cancel; job không tồn tại → cancelled false', async () => {
    const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:' });
    engines.push(engine);
    const res = await engine.dispatch({ apiVersion: 1, id: 'c1', kind: 'command', name: 'audit.cancel', input: { jobId: '01JF0000000000000000000000' } } as never);
    expect(res).toMatchObject({ ok: true, output: { cancelled: false } });
  });

  it('F13 R4: registrar audit đăng ký việc dừng job lúc tắt engine (onClose)', async () => {
    const stops: (() => void)[] = [];
    const env = kernelEnv();
    try {
      // Registrar audit đứng cuối danh sách `handlerRegistrars`.
      handlerRegistrars({ git: null, onClose: (stop) => stops.push(stop) }).at(-1)?.(env.router);
      expect(stops).toHaveLength(1);
      expect(await env.call('audit.cancel', { jobId: '01JF0000000000000000000000' })).toEqual({ cancelled: false });
      stops[0]?.();
    } finally {
      env.close();
    }
  });
});
