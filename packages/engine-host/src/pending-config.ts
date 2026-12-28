// Ảnh chụp cấu hình git còn chờ so (T-10-18, F10 R2b): engine dừng giữa lượt agent, hay lần so sau lượt bị lỗi, thì
// `workspace_json.gitConfig` còn đó và config trong `.git` chưa ai kiểm. Lõi tự so khi session chạy tiếp; ở đây lo phần còn
// lại: so hết lúc engine khởi động (trước mọi lượt agent mới, và để `git status` của dev ở checkout chính không gặp config
// lạ), và so lại trước lệnh git của engine trên worktree của một session chưa chạy tiếp (dọn worktree, xem file đổi).
// So xong thì gỡ ảnh chụp khỏi DB; còn chỗ chưa đặt lại được thì giữ phần đó kèm dấu đã đặt lại xong (`markApplied`), để từ đó
// chỉ báo và từ chối chứ không ghi đè thay đổi dev làm sau đó mỗi lần khởi động.
import path from 'node:path';
import { WorkspaceError, describeGitConfigChanges, markApplied } from '@aidev/adapter-git';
import { WorkspaceInfoSchema, type GitConfigChange, type GitConfigSnapshot } from '@aidev/contracts';
import { type KernelServices, storeGitConfigSnapshot } from '@aidev/kernel';
import type { RepoConfigCoordinator } from './git-config-repo.ts';

export interface PendingConfig {
  sessionId: string;
  path: string;
  gitDir: string;
  snapshot: GitConfigSnapshot;
}

export interface PendingConfigStore {
  list(): PendingConfig[];
  /** Thay ảnh chụp chờ của session (null = gỡ); không làm gì nếu trong DB không còn là `was`. */
  replace(was: PendingConfig, next: GitConfigSnapshot | null): void;
}

export function pendingConfigStore(services: KernelServices): PendingConfigStore {
  const list = (): PendingConfig[] =>
    services.db
      .prepare(`SELECT id, workspace_json AS ws FROM sessions WHERE CASE WHEN json_valid(workspace_json) THEN json_type(workspace_json, '$.gitConfig') END = 'object'`)
      .all<{ id: string; ws: string }>()
      .flatMap(({ id, ws }) => {
        const info = WorkspaceInfoSchema.safeParse(JSON.parse(ws));
        const { gitDir, gitConfig, path: at } = info.success ? info.data : {};
        return gitDir !== undefined && gitConfig !== undefined && at !== undefined ? [{ sessionId: id, path: at, gitDir, snapshot: gitConfig }] : [];
      });
  return {
    list,
    replace(was, next) {
      if (list().some((p) => p.sessionId === was.sessionId && p.snapshot.salt === was.snapshot.salt)) storeGitConfigSnapshot(services, was.sessionId, next);
    },
  };
}

export interface PendingConfigGate {
  /** So hết ảnh chụp chờ lúc engine khởi động; không bao giờ từ chối (lỗi từng session đi qua `onError`). */
  ready: Promise<void>;
  /** Trước lệnh git của engine trên worktree `at`: còn ảnh chụp chờ thì so và khôi phục; còn chỗ chưa khôi phục được → `dirty_tree`. */
  before(at: string): Promise<void>;
}

export function pendingConfigGate(store: PendingConfigStore, config: Pick<RepoConfigCoordinator, 'settle'>, onError: (err: unknown) => void): PendingConfigGate {
  /** Thay đổi còn lại (chưa khôi phục được) của phần áp cho worktree đó. */
  const settle = async (p: PendingConfig): Promise<GitConfigChange[]> => {
    const res = await config.settle(p);
    // Session đang có lượt chạy: lượt đó tự so khi xong.
    if (res === null) return [];
    const all = [...res.own, ...res.others];
    if (all.length > 0) onError(new Error(`Session ${p.sessionId}: ${describeGitConfigChanges({ changes: all })}`));
    const left = res.own.filter((c) => !c.restored);
    // Chỉ giữ phần chưa khôi phục được, để lần sau còn từ chối; phần đã xong không so lại nữa.
    const files = p.snapshot.files.filter((f) => left.some((c) => c.file === f.path));
    store.replace(p, left.length === 0 ? null : markApplied({ ...p.snapshot, files, modulesDirs: [] }));
    return left;
  };
  const sweep = async (): Promise<void> => {
    for (const p of store.list()) await settle(p).catch(onError);
  };
  const ready = sweep().catch(onError);
  return {
    ready,
    async before(at) {
      await ready;
      const p = store.list().find((x) => path.relative(x.path, at) === '');
      const left = p ? await settle(p) : [];
      if (left.length === 0) return;
      const list = left.slice(0, 10).map((c) => `${c.file}${c.key === '' ? '' : `: ${c.key}`}`).join('; ');
      throw new WorkspaceError(
        'dirty_tree',
        `Cấu hình git bị đổi trong lượt agent trước và chưa đặt lại được (${list}). Xem và sửa các chỗ này rồi thử lại; ` +
          `nếu là thay đổi của bạn và chỉ cần gỡ worktree thì chạy: git worktree remove --force "${at}"`,
      );
    },
  };
}
