// `step_runs.head_before` / `head_after` (02 §10.1; F10 plan §6, T-10-10): HEAD của worktree trước và sau bước có
// `defaults.recordHead` (`git.commit`). F03 "Diff vòng này" và F07 đọc `head_before..head_after`. Đọc HEAD lỗi → cột để
// `null` (bước tự báo lỗi git của nó), không làm hỏng bước.
import type { WorkspaceInfo } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import type { SessionWorktreePort } from '../session/worktree-port.ts';

export interface HeadRecorder {
  before(): Promise<void>;
  after(): Promise<void>;
}

export function headRecorder(
  services: KernelServices, port: SessionWorktreePort, ws: WorkspaceInfo, stepRunId: string, onError?: ((err: unknown) => void) | undefined,
): HeadRecorder {
  const read = async (): Promise<string | null> => {
    if (ws.gitDir === undefined) return null;
    try {
      return await port.readHead({ path: ws.path, gitDir: ws.gitDir });
    } catch (err) {
      onError?.(err);
      return null;
    }
  };
  const write = (col: 'head_before' | 'head_after', sha: string | null) => {
    if (sha === null) return;
    services.db.prepare(`UPDATE step_runs SET ${col} = ? WHERE id = ?`).run(sha, stepRunId);
  };
  return {
    before: async () => write('head_before', await read()),
    after: async () => write('head_after', await read()),
  };
}
