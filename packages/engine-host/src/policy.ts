// Cổng dữ liệu của bước `policy` (T-08-08, F08 R8–R11) gắn vào `ctx.checks`: policy đã hợp ở khe `policy` của snapshot
// (T-08-12, INV-04), `checkedSha` của `check` passed cuối, `memory_commits` của session, và đọc diff / nội dung / commit
// bằng `adapters/git` (T-08-04) ghim vào `gitDir` của worktree (`workspace_json`), không tin file `.git` trong cây.
import path from 'node:path';
import { type GitClient, commitsBetween, isAncestorOf, pinGit, readDiff, showFile } from '@aidev/adapter-git';
import { WorkspaceInfoSchema, type Db } from '@aidev/contracts';
import { readSnapshot } from '@aidev/kernel';
import type { PolicyPort } from '@aidev/steps';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Nội dung file lớn hơn mức này không nạp (quy tắc cần nội dung coi như đã sửa — fail closed). */
const SHOW_MAX_BYTES = 1024 * 1024;

interface Row {
  snapshot: string;
  ws: string | null;
}

const sessionRow = (db: Db, sessionId: string): Row | undefined =>
  db.prepare('SELECT workflow_snapshot AS snapshot, workspace_json AS ws FROM sessions WHERE id = ?').get<Row>(sessionId);

/** Git ghim vào `gitDir` của worktree session; ném lỗi khi session không có worktree đã ghim. */
export function pinnedSession(db: Db, git: GitClient, sessionId: string, row = sessionRow(db, sessionId)): () => { git: GitClient; dir: string } {
  const info = row?.ws ? WorkspaceInfoSchema.safeParse(JSON.parse(row.ws)) : null;
  // Một client cho mọi lần đọc: object đã kiểm mã băm được nhớ theo client.
  let client: { git: GitClient; dir: string } | undefined;
  return () => {
    if (!info?.success || info.data.gitDir === undefined) throw new Error('session không có worktree đã ghim gitDir');
    const { path: dir, gitDir } = info.data;
    // `<common>/worktrees/<tên>` → `<common>` (worktree do engine tạo), như `session-git.ts`.
    return (client ??= { git: pinGit(git, dir, gitDir, path.dirname(path.dirname(gitDir))), dir });
  };
}

export function policyPort(db: Db, git: GitClient, sessionId: string): PolicyPort {
  const row = sessionRow(db, sessionId);
  const pinned = pinnedSession(db, git, sessionId, row);
  const snap = () => (row ? readSnapshot(db, row.snapshot) : null);
  return {
    snapshotPolicy: () => snap()?.slots.policy,
    lastCheckedSha() {
      const s = snap();
      if (!s) return null;
      const checks = new Set(s.workflow.steps.filter((x) => x.uses === 'check').map((x) => x.id));
      const runs = db
        .prepare(`SELECT step_id AS stepId, checked_sha AS sha FROM step_runs WHERE session_id = ? AND state = 'passed' AND checked_sha IS NOT NULL ORDER BY rowid DESC LIMIT 500`)
        .all<{ stepId: string; sha: string }>(sessionId);
      const hit = runs.find((r) => checks.has(r.stepId) && SHA.test(r.sha));
      return hit ? hit.sha : null;
    },
    approvedMemory: () =>
      new Map(db.prepare('SELECT sha, content_hash AS hash FROM memory_commits WHERE session_id = ? LIMIT 500').all<{ sha: string; hash: string }>(sessionId).map((m) => [m.sha, m.hash])),
    async diff(from, to, signal) {
      const p = pinned();
      return readDiff(p.git, p.dir, from, to, signal ? { signal } : {});
    },
    async show(sha, file, signal) {
      const p = pinned();
      return showFile(p.git, p.dir, sha, file, SHOW_MAX_BYTES, signal ? { signal } : {});
    },
    async isAncestor(ancestor, sha, signal) {
      const p = pinned();
      return isAncestorOf(p.git, p.dir, ancestor, sha, signal ? { signal } : {});
    },
    async commits(from, to, signal) {
      const p = pinned();
      return commitsBetween(p.git, p.dir, from, to, signal ? { signal } : {});
    },
  };
}
