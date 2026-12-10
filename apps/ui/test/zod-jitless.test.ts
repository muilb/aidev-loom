// T-16-02 / 01 §6.4: CSP renderer cấm eval — zod không được dò `new Function` khi contracts nạp.
import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import '../src/zod-jitless.ts';

describe('zod jitless trong renderer (T-16-02, CSP 01 §6.4)', () => {
  it('T-16-02: main.tsx import zod-jitless đầu tiên', () => {
    const src = fs.readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
    const firstImport = src.split('\n').find((l) => l.startsWith('import '));
    expect(firstImport).toMatch(/^import '\.\/zod-jitless\.ts';/);
  });

  it('T-16-02: nạp contracts và parse object không gọi Function (không vi phạm script-src eval)', async () => {
    const spy = vi.spyOn(globalThis, 'Function');
    const { ApiErrorSchema } = await import('@aidev/contracts');
    ApiErrorSchema.safeParse({ code: 'x', message: 'y' });
    expect(spy).not.toHaveBeenCalled();
    expect((globalThis as { __zod_globalConfig?: { jitless?: boolean } }).__zod_globalConfig?.jitless).toBe(true);
    spy.mockRestore();
  });
});
