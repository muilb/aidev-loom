// Tắt app cùng mọi tiến trình con sau khi kiểm gói, mỗi hệ một cách (T-16-81).
import { spawnSync, type SpawnOptions } from 'node:child_process';
import type { DesktopPlatform } from '@aidev/engine-host/platform';

interface ProcessTree {
  /** Tuỳ chọn khi mở app, để `kill` tìm được cả cây. */
  spawn: Pick<SpawnOptions, 'detached'>;
  kill(pid: number): void;
}

export const PROCESS_TREE: Readonly<Record<DesktopPlatform['id'], ProcessTree>> = {
  'win32-x64': {
    spawn: {},
    kill: (pid) => void spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }),
  },
  // App là trưởng nhóm tiến trình riêng; số âm là gửi cho cả nhóm.
  'linux-x64': { spawn: { detached: true }, kill: (pid) => void process.kill(-pid, 'SIGKILL') },
};
