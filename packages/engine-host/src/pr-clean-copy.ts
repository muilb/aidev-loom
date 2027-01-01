// Lệnh tạo PR có nhận biến môi trường (`pr.env`, F10 R6e, T-10-52) chạy từ bản sạch ở commit cấu hình của session, không phải worktree:
// script của nhóm nằm trong repo luôn là bản đã có ở branch base.
import path from 'node:path';
import { type GitClient, type OriginAddress, withCleanCopy } from '@aidev/adapter-git';
import type { Db, WorkspacePin } from '@aidev/contracts';
import { type PinnedWorktree, pinOf } from '@aidev/kernel';

/** Nơi đặt các bản sạch, dưới `<AIDEV_HOME>`. */
export const PR_COPY_DIR = 'pr-command';
/** Branch do app tạo cho session, không phải branch của nhóm. */
const SESSION_BRANCH = /^aidev\//;

interface Row { id: string; projectId: string | null; parentId: string | null; workspacePinJson: string | null }
const ROW_SQL = 'SELECT id, project_id AS projectId, parent_id AS parentId, workspace_pin_json AS workspacePinJson FROM sessions';

/** Session cùng project đang giữ `branch`; null = máy này không biết (branch của người khác, của máy khác). */
function ownerOf(db: Db, projectId: string | null, branch: string): Row | undefined {
  const rows = db.prepare(`${ROW_SQL} WHERE project_id = ? AND json_extract(workspace_json, '$.branch') = ? ORDER BY seq`);
  return rows.get<Row>(projectId, branch);
}

/**
 * Base đã chốt của session đầu chuỗi, lúc chưa có agent nào của chuỗi chạy: session tách từ session khác (R8), hay lấy base là branch của session khác, thì đi ngược
 * tới session bắt đầu từ branch của nhóm. Null = không tìm được, bên gọi không chạy lệnh.
 */
export function startPin(db: Db, sessionId: string): WorkspacePin | null {
  const byId = (id: string) => db.prepare(`${ROW_SQL} WHERE id = ?`).get<Row>(id);
  const seen = new Set<string>();
  let at = byId(sessionId);
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    const pin = pinOf(at);
    if (!pin) return null;
    const parent = at.parentId === null ? undefined : byId(at.parentId);
    if (parent?.projectId === at.projectId && parent?.workspacePinJson) at = parent;
    else if (SESSION_BRANCH.test(pin.baseBranch)) at = ownerOf(db, at.projectId, pin.baseBranch);
    else return pin;
  }
  return null;
}

/** Base đã chốt của chính session, không đi ngược chuỗi. */
export function ownPin(db: Db, sessionId: string): WorkspacePin | null {
  const row = db.prepare(`${ROW_SQL} WHERE id = ?`).get<Row>(sessionId);
  return row ? pinOf(row) : null;
}

export interface PrCopyRequest extends PinnedWorktree {
  branch: string;
  baseBranch: string;
  origin: OriginAddress;
  sha: string;
  signal: AbortSignal;
}

/** Dựng bản sạch của `sha` từ kho của session, gọi `fn` ở đó rồi xoá. `gitDir` là `<repo>/.git/worktrees/<tên>` do app tạo. */
export const prCleanCopy = (git: GitClient, aidevHome: string) => <T>({ gitDir, path: _worktree, ...r }: PrCopyRequest, fn: (dir: string) => Promise<T>): Promise<T> =>
  withCleanCopy(git, { ...r, commonDir: path.dirname(path.dirname(gitDir)), parent: path.join(aidevHome, PR_COPY_DIR) }, fn);
