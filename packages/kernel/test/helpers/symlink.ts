import fs from 'node:fs';
import type { TestContext } from 'vitest';

/** Windows chỉ cho tạo liên kết tới file khi có quyền hoặc bật Developer Mode. */
export function symlinkOrSkip(ctx: TestContext, target: string, link: string): void {
  try {
    fs.symlinkSync(target, link);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EPERM') ctx.skip('không có quyền tạo liên kết tới file');
    throw err;
  }
}
