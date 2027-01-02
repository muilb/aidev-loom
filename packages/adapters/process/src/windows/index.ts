// Bản Windows của giao diện chung (ADR-006, ADR-049).
import type { ProcessPlatform } from '../platform-api.ts';
import { batchSpec, shellSpec } from './cmd.ts';
import { createTreeKiller, onTreeKillFallback, treeKillFallback } from './job-object.ts';
import { canonicalPath, isInside, pathKey } from './paths.ts';
import { isBatchFile, resolveExecutable, searchDirs } from './resolve.ts';
import { finishTreeKills } from './taskkill.ts';

export const windowsPlatform: ProcessPlatform = {
  searchDirs,
  resolveExecutable,
  commandSpec: (command, args, env, parentEnv) => {
    const file = resolveExecutable(command, env);
    return isBatchFile(file) ? batchSpec(file, args, parentEnv) : { file, args: [...args], verbatim: false };
  },
  shellSpec,
  canonicalPath,
  pathKey,
  isInside,
  createTreeKiller,
  treeKillFallback,
  onTreeKillFallback,
  finishTreeKills,
};
