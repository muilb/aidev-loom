// S6 (chậm) — INV-19 / AC-10-09: 4 session cùng bắt đầu trên một repo, mỗi session commit 5 lần rồi push lên
// remote cục bộ → 4 worktree, 4 branch, không lỗi `.lock`, `git fsck` sạch. Lặp `AIDEV_S6_REPEAT` lần (mặc định 3;
// AC yêu cầu 20 — chạy tay: AIDEV_S6_REPEAT=20).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeKit, repoWithRemote, write } from '../helpers.ts';

const win = process.platform === 'win32';
const repeat = Number(process.env['AIDEV_S6_REPEAT'] ?? '3');

describe.runIf(win)('INV-19 song song (AC-10-09)', () => {
  for (let round = 1; round <= repeat; round++) {
    it(`INV-19: vòng ${round}/${repeat} — 4 session × 5 commit + push`, async () => {
      // Không thử lại khi gặp .lock: mọi lỗi .lock ở đây là lỗi của mutex, phải lộ ra.
      const { git, ws } = makeKit({ lockRetryDelaysMs: [] });
      const { root, repo, remote, base } = await repoWithRemote(git);
      const shas = await Promise.all(
        [1, 2, 3, 4].map(async (n) => {
          const wt = path.join(root, `wt ${n}`);
          await ws.addWorktree({ repo, path: wt, branch: `aidev/s6/p${n}`, startSha: base });
          let sha = '';
          for (let c = 0; c < 5; c++) {
            write(wt, { [`f${n}.txt`]: `${n}-${c}` });
            sha = (await ws.commitAll({ worktree: wt, message: `${n}-${c}` })).sha ?? '';
          }
          await ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: sha, branch: `aidev/s6/${n}-p`, user: 's6', lfs: false });
          return sha;
        }),
      );
      for (const [i, sha] of shas.entries()) expect(await git.out(remote, ['rev-parse', `refs/heads/aidev/s6/${i + 1}-p`])).toBe(sha);
      expect((await git.run(repo, ['fsck', '--no-progress'])).exitCode).toBe(0);
    });
  }
});
