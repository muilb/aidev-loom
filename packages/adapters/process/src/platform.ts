// Chỗ DUY NHẤT của package hỏi hệ điều hành (ADR-049, luật lint T-08-40): chọn bản cài một lần lúc nạp module.
import type { ProcessPlatform } from './platform-api.ts';
import { unportedPlatform } from './unported.ts';
import { windowsPlatform } from './windows/index.ts';

export function platformFor(os: NodeJS.Platform): ProcessPlatform {
  return os === 'win32' ? windowsPlatform : unportedPlatform;
}

export const currentPlatform: ProcessPlatform = platformFor(process.platform);

export const {
  canonicalPath, createTreeKiller, finishTreeKills, isInside, onTreeKillFallback, pathKey, resolveExecutable, searchDirs, treeKillFallback,
} = currentPlatform;
