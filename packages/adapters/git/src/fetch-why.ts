// Đọc vì sao `git fetch` lỗi để app chỉ đúng bước sửa (F12 R23; T-10-71). Git luôn viết tiếng Anh ở đây (`LC_MESSAGES=C`).
import { type FetchFailure, redactSecrets } from '@aidev/contracts';
import { GitCommandError } from './git.ts';

export interface FetchError {
  why: FetchFailure;
  /** Dòng git báo, đã che secret; rỗng khi git không báo gì. */
  text: string;
}

const TEXT_MAX = 300;

/**
 * Thứ tự có nghĩa. `Could not read from remote repository` của SSH đứng sau mọi nguyên nhân nên không dùng để phân loại. GitHub trả "not found" cả
 * khi tài khoản không có quyền, nên hai chuyện đó chung một loại. "Permission denied" trống không có thể là không ghi được trong `.git` trên máy này, không phải quyền ở remote.
 */
const SIGNS: readonly (readonly [FetchFailure, RegExp])[] = [
  ['no_branch', /couldn't find remote ref/i],
  ['login', /could not read (?:Username|Password)|Authentication failed|terminal prompts disabled|user interactivity has been disabled|Invalid username or (?:password|token)|Permission denied \([^)]*publickey|returned error: 401/i],
  ['access', /Repository not found|repository '[^']*' not found|returned error: 40[34]|does not appear to be a git repository|Permission to \S+ denied|Access (?:to \S+ )?denied|^remote: .*Permission denied/i],
  ['network', /Could not resolve (?:host|proxy)|Failed to connect|Couldn't connect|Connection (?:was )?(?:refused|reset|aborted|timed out|closed)|Network is unreachable|No route to host|Operation timed out/i],
];

export function fetchError(e: unknown): FetchError {
  if (!(e instanceof GitCommandError)) return { why: 'other', text: '' };
  if (e.result.outcome === 'timeout') return { why: 'timeout', text: '' };
  const lines = e.result.stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  for (const [why, sign] of SIGNS) {
    const line = lines.find((l) => sign.test(l));
    if (line !== undefined) return { why, text: shown(line) };
  }
  return { why: 'other', text: shown(lines.find((l) => /^(?:fatal|error):/i.test(l)) ?? lines.at(-1) ?? '') };
}

/** Che trước rồi mới cắt: cắt trước thì một khoá bị cụt có thể lọt qua mẫu che. */
const shown = (line: string): string => redactSecrets(line).slice(0, TEXT_MAX);
