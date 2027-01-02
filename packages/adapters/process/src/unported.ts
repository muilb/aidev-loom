// Hệ chưa có bản riêng: giữ đúng cách chạy từ trước ADR-049, tức luật lệnh và đường dẫn của Windows, dừng thì chỉ dừng process
// gốc. T-08-41 (lệnh, đường dẫn) và T-08-42 (dừng cả cây) thay file này bằng bản Linux.
import type { ProcessPlatform, ProcessTree } from './platform-api.ts';
import { windowsPlatform } from './windows/index.ts';
import { pidAlive } from './windows/taskkill.ts';

function rootOnlyTree(pid: number): ProcessTree {
  let killed = false;
  return {
    method: 'taskkill',
    kill: () => {
      if (killed) return;
      killed = true;
      if (pidAlive(pid)) process.kill(pid);
    },
    dispose: () => undefined,
  };
}

export const unportedPlatform: ProcessPlatform = {
  ...windowsPlatform,
  createTreeKiller: () => ({ method: 'taskkill', attach: rootOnlyTree }),
  treeKillFallback: () => null,
  onTreeKillFallback: () => () => undefined,
  finishTreeKills: () => true,
};
