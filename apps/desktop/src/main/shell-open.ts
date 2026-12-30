// `window.aidev.shell` phía main (F01 plan §4, Q4; T-01-12): mở URL `https:` bằng trình duyệt mặc định và mở thư mục
// worktree của session. Renderer là bên KHÔNG tin cậy: URL được kiểm lại ở đây, đường dẫn không bao giờ nhận từ renderer
// mà suy từ `sessionId` + `session.get`. Không import electron: `ShellOpener` do index.ts truyền (bản E2E: ghi lại).
import fs from 'node:fs/promises';
import path from 'node:path';
import { ApiFailure, type EngineApi, IdSchema, apiError } from '@aidev/contracts';

/** Phần `electron.shell` được dùng. `openPath` trả chuỗi rỗng khi mở được, ngược lại là lý do. */
export interface ShellOpener {
  openExternal(url: string): Promise<void>;
  openPath(dir: string): Promise<string>;
}

export interface ShellBridge {
  openExternal(url: unknown): Promise<void>;
  openSessionFolder(sessionId: unknown): Promise<void>;
  /** Thư mục giấy phép thư viện của bản cài (T-16-59). */
  openLicenses(): Promise<void>;
}

export interface ShellBridgeOptions {
  engine: Pick<EngineApi, 'call'>;
  aidevHome: string;
  licensesDir: string;
  opener: ShellOpener;
}

/** Cùng trần với `SessionGitView.prUrl` của contracts. */
const URL_MAX = 2000;
/**
 * `https://` viết đủ, không khoảng trắng / ký tự điều khiển / `\`: `new URL` tự bỏ tab, xuống dòng và đổi `\` thành `/`,
 * nên chuỗi có các ký tự đó sẽ mở một địa chỉ khác với chuỗi đã hiện cho người dùng.
 */
// eslint-disable-next-line no-control-regex -- cố ý chặn ký tự điều khiển
const HTTPS_RE = /^https:\/\/[^\s\\\u0000-\u001f\u007f-\u009f]+$/i;

/** URL chuẩn hoá để mở, hoặc `null` nếu không được mở. Thông tin đăng nhập trong URL (`https://a@b/`) bị từ chối. */
export function externalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > URL_MAX || !HTTPS_RE.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : null;
}

const missing = (): ApiFailure => new ApiFailure(apiError('not_found', 'Thư mục worktree không còn', { reason: 'worktree_missing' }));

/**
 * `<AIDEV_HOME>/worktrees/<sessionId>` (F10 R1, cùng quy tắc với `sessionWorktreePath` của adapters/git: `session.get` chưa
 * trả đường dẫn). Phải là thư mục thật: agent ghi được trong worktree, nên junction / symlink đặt thế chỗ (kể cả trỏ tới
 * UNC) bị từ chối trước khi đi theo nó.
 */
async function worktreeDir(aidevHome: string, sessionId: string): Promise<string> {
  const dir = path.join(aidevHome, 'worktrees', sessionId);
  const stat = await fs.lstat(dir).catch(() => null);
  if (!stat) throw missing();
  if (!stat.isDirectory()) throw new ApiFailure(apiError('conflict', 'Worktree không phải thư mục thật', { reason: 'worktree_invalid' }));
  return dir;
}

export function createShellBridge(opts: ShellBridgeOptions): ShellBridge {
  const openFolder = async (dir: string): Promise<void> => {
    if ((await opts.opener.openPath(dir)) !== '') throw new ApiFailure(apiError('internal', 'Hệ điều hành không mở được thư mục', { reason: 'open_failed' }));
  };
  return {
    async openExternal(raw) {
      const url = externalUrl(raw);
      // Không kèm URL trong lỗi / log: query có thể chứa token.
      if (url === null) throw new ApiFailure(apiError('invalid_input', 'Chỉ mở được URL https:// hợp lệ', { reason: 'url_not_allowed' }));
      // Lỗi của hệ điều hành có thể chứa URL: không chuyển nguyên văn.
      await opts.opener.openExternal(url).catch(() => {
        throw new ApiFailure(apiError('internal', 'Hệ điều hành không mở được URL', { reason: 'open_failed' }));
      });
    },
    async openSessionFolder(raw) {
      const id = IdSchema.safeParse(raw);
      if (!id.success) throw new ApiFailure(apiError('invalid_input', 'sessionId không hợp lệ', { reason: 'session_id' }));
      const { git } = await opts.engine.call('session.get', { sessionId: id.data });
      if (!git) throw new ApiFailure(apiError('not_found', 'Session không có worktree', { reason: 'no_worktree' }));
      await openFolder(await worktreeDir(opts.aidevHome, id.data));
    },
    openLicenses: () => openFolder(opts.licensesDir),
  };
}
