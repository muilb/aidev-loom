// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { uncommittedFiles } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

describe('adapters/git — thời gian hỏi file .aidev/ chưa commit (T-12-17)', () => {
  it('T-17-70: repo 60 000 file ngoài `.aidev/` không làm lần hỏi chậm theo', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo lớn');
    await initRepo(git, root, { '.aidev/a.yaml': 'a\n' });
    const blob = await git.out(root, ['rev-parse', 'HEAD:.aidev/a.yaml']);
    // Chỉ ghi vào index: tạo từng ấy file thật trên Windows mất cả phút.
    const entries = Array.from({ length: 60_000 }, (_, i) => `100644 ${blob}\tsrc/${i}.ts\n`).join('');
    await git.run(root, ['update-index', '--index-info'], { stdin: entries });
    await git.run(root, ['commit', '-qm', 'x']);
    write(root, { '.aidev/a.yaml': 'a2\n' });
    const head = await git.out(root, ['rev-parse', 'HEAD']);
    // Một lệnh `git diff <sha> -- .aidev` ở repo này mất khoảng 5 giây trên máy nhanh.
    const started = performance.now();
    expect(await uncommittedFiles(git, root, head, '.aidev')).toEqual(['.aidev/a.yaml']);
    expect(performance.now() - started).toBeLessThan(3000);
  }, 60_000);
});
