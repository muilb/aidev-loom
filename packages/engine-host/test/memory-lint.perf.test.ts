// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import { describe, expect, it } from 'vitest';
import { lintMemoryAt } from '../src/index.ts';
import { DIR, md, repo } from './memory-lint-repo.ts';

describe('engine-host: thời gian lintMemoryAt (T-15-13)', () => {
  it('F15 R21: kho 1 000 mục trên git thật', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 1000; i++) files[`${DIR}nhom-${i % 20}/muc-${i}.md`] = md(`muc-${i}`, { paths: 'src/**, "**/a.ts"', body: `Nội dung ${'x'.repeat(800)} [[muc-${(i + 1) % 1000}]]` });
    const r = repo(files);
    const start = performance.now();
    expect(await lintMemoryAt(r.root, 'HEAD')).toMatchObject({ units: 1000, issues: [] });
    const ms = performance.now() - start;
    console.log(`lintMemoryAt 1 000 mục: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(10_000);
  }, 90_000);
});
