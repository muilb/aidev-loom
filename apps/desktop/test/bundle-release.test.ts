// README Phase 1 §8 Q6: chế độ E2E chặn LÚC BUILD — bản phát hành không chứa nhánh / chuỗi đánh dấu E2E.
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { E2E_MARKERS, TARGETS, bundleOptions } from '../build/bundle.ts';
import type { TargetName, Variant } from '../build/bundle.ts';

async function bundleText(target: TargetName, v: Variant): Promise<string> {
  const r = await build({ ...bundleOptions(target, v), write: false });
  const file = r.outputFiles?.[0];
  if (!file) throw new Error(`esbuild không trả output cho ${target}`);
  return file.text;
}

describe('Q6 — hằng số build __AIDEV_E2E__', () => {
  it.each(TARGETS)('Q6: bundle phát hành %s không chứa chuỗi đánh dấu E2E', async (target) => {
    const text = await bundleText(target, { e2e: false });
    for (const marker of E2E_MARKERS) expect(text, `${target} chứa ${marker}`).not.toContain(marker);
  });

  it('Q6: bundle E2E của main có móc Playwright (test trên không rỗng nghĩa)', async () => {
    const text = await bundleText('main', { e2e: true });
    expect(text).toContain('__aidevE2E');
    expect(text).not.toContain('__AIDEV_E2E__');
  });

  it('Q6: main không đọc biến env nào để bật chế độ test', async () => {
    const text = await bundleText('main', { e2e: false });
    const envReads = [...text.matchAll(/process\.env\[?\.?["']?([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
    expect(envReads.filter((k) => k !== undefined && /e2e|test|fake|smoke/i.test(k))).toEqual([]);
  });
});
