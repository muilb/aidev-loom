// Cổng Self-test của `service-project` (F08 R7, T-08-09) nối bằng `adapters/git` + runner check của engine (`checksWiring`):
// worktree tạm tách rời (`--detach`, không tạo branch) ở `<AIDEV_HOME>/worktrees/self-test-<id>` từ HEAD của repo, tạo và
// gỡ trong khoá repo dùng chung (INV-19); output check ở `<AIDEV_HOME>/self-test/<projectId>/<id>/` (chỉ giữ lần mới nhất).
// Worktree tạm còn sót lại vì engine dừng giữa chừng được gỡ ở lần Self-test sau của cùng repo.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type GitClient, type GitWorkspace, type RepoMutex, clearCreating, markCreating, markedIn, worktreeGitDir } from '@aidev/adapter-git';
import { pathKey } from '@aidev/adapter-process';
import type { SelfTestPort } from '@aidev/service-project';
import type { ChecksWiring } from './checks.ts';

export const SELF_TEST_PREFIX = 'self-test-';
/** `submodule update` có thể tải mạng (như worktree của session). */
const SUBMODULE_TIMEOUT_MS = 300_000;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export interface SelfTestDeps {
  git: GitClient;
  /** Khoá repo dùng chung với workspace của engine. */
  mutex: RepoMutex;
  workspace: Pick<GitWorkspace, 'repoKey' | 'dropHalfRecords'>;
  aidevHome: string;
  checks: Pick<ChecksWiring, 'selfTest'>;
}

const quiet = async (fn: () => Promise<unknown>): Promise<void> => {
  try {
    await fn();
  } catch {
    // dọn tiếp bước sau
  }
};

export function selfTestPort(d: SelfTestDeps): SelfTestPort {
  const worktreesDir = path.join(d.aidevHome, 'worktrees');
  /** Worktree / thư mục output của các lần Self-test đang chạy (không được dọn như đồ sót). */
  const running = new Set<string>();
  const removeWorktree = async (repo: string, wt: string): Promise<void> => {
    await quiet(() => d.git.run(repo, ['worktree', 'remove', '--force', '--force', wt], { okCodes: [0, 128] }));
    if (fs.existsSync(wt)) await quiet(() => fs.promises.rm(wt, { recursive: true, force: true }));
    // Còn thư mục thì giữ dấu để lần sau gỡ nốt.
    if (!fs.existsSync(wt)) await quiet(() => clearCreating(wt));
  };
  /** Worktree tạm của repo này còn sót (engine dừng giữa chừng): đường dẫn đúng dạng của Self-test và không đang chạy. */
  const stale = async (repo: string): Promise<string[]> => {
    const list = await d.git.out(repo, ['worktree', 'list', '--porcelain']);
    const parent = pathKey(worktreesDir);
    const known = list.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
    // Lần tạo dở mà git không còn bản ghi thì chỉ còn dấu.
    return [...known, ...markedIn(worktreesDir, repo)]
      .filter((p) => path.basename(p).startsWith(SELF_TEST_PREFIX) && pathKey(path.dirname(p)) === parent && !running.has(pathKey(p)));
  };
  /** Chỉ giữ output của lần mới nhất (và các lần đang chạy) của project. */
  const pruneOutput = async (projectDir: string): Promise<void> => {
    const names = fs.existsSync(projectDir) ? fs.readdirSync(projectDir) : [];
    for (const n of names) {
      const p = path.join(projectDir, n);
      if (!running.has(pathKey(p))) await quiet(() => fs.promises.rm(p, { recursive: true, force: true }));
    }
  };

  return {
    async head(repo) {
      const r = await d.git.run(repo, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'], { okCodes: [0, 1, 128] });
      const sha = r.stdout.trim();
      return r.exitCode === 0 && SHA.test(sha) ? sha : null;
    },
    async withWorktree({ repo, projectId, sha }, fn) {
      if (!SHA.test(sha)) throw new Error(`self-test: sha không đầy đủ: ${sha}`);
      const id = randomUUID();
      const wt = path.join(worktreesDir, `${SELF_TEST_PREFIX}${id}`);
      const projectDir = path.join(d.aidevHome, 'self-test', projectId);
      const out = path.join(projectDir, id);
      running.add(pathKey(wt));
      running.add(pathKey(out));
      let key: string | undefined;
      let release: (() => void) | undefined;
      try {
        fs.mkdirSync(worktreesDir, { recursive: true });
        key = await d.workspace.repoKey(repo);
        await d.workspace.dropHalfRecords(repo);
        const gitDir = await d.mutex.run(key, async () => {
          for (const old of await stale(repo)) await removeWorktree(repo, old);
          await quiet(() => d.git.run(repo, ['worktree', 'prune']));
          await markCreating({ repo, path: wt, sessionId: path.basename(wt), branch: '', startSha: sha });
          await d.git.run(repo, ['worktree', 'add', '--detach', wt, sha]);
          await clearCreating(wt);
          if (fs.existsSync(path.join(wt, '.gitmodules'))) {
            await d.git.run(wt, ['submodule', 'update', '--init', '--recursive'], { timeoutMs: SUBMODULE_TIMEOUT_MS });
          }
          return worktreeGitDir(d.git, repo, wt);
        });
        await pruneOutput(projectDir);
        const real = fs.realpathSync.native(wt);
        const r = d.checks.selfTest(out, { path: real, gitDir });
        release = r.release;
        return await fn({ path: real, runner: r.runner });
      } finally {
        release?.();
        if (key !== undefined) {
          await quiet(() => d.workspace.dropHalfRecords(repo, wt));
          await d.mutex.run(key, async () => {
            await removeWorktree(repo, wt);
            await quiet(() => d.git.run(repo, ['worktree', 'prune']));
          });
        }
        running.delete(pathKey(wt));
        running.delete(pathKey(out));
      }
    },
  };
}
