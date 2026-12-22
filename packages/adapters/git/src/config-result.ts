// Kết quả so cấu hình git (contracts `GitConfigEnforceResult`, review #234, #245) và trần của ảnh chụp (fail-closed): tách
// khỏi `config-guard.ts` (chụp / so / khôi phục) cho gọn.
import { createHash } from 'node:crypto';
import {
  GIT_CONFIG_SNAPSHOT_LIMITS, isSecretGitConfigKey, type GitConfigChange, type GitConfigChangeKind, type GitConfigEnforceResult,
  type GitConfigValue,
} from '@aidev/contracts';

/** `repo`: config repo chung / worktree / submodule và file chúng include; `global`: config toàn cục và file nó include. */
export type GitConfigScope = 'repo' | 'global';

/**
 * Cấu hình git thật vượt trần của ảnh chụp (`GIT_CONFIG_SNAPSHOT_LIMITS`: hơn 512 khoá nguy hiểm trong một file, hơn 256
 * file…): không cắt bớt ảnh chụp (phần bị cắt sẽ không được so), từ chối chụp để bước agent không chạy (fail-closed,
 * review #245). Dev dọn cấu hình rồi chạy lại.
 */
export class GitConfigLimitError extends Error {
  readonly code = 'workspace_error';
  readonly reason = 'git_config_too_large';
  /** File vượt trần (`''` khi vượt trần số file / số thư mục `modules/`). */
  readonly file: string;
  constructor(file: string, message: string) {
    super(message);
    this.name = 'GitConfigLimitError';
    this.file = file;
  }
}

/** Một chỗ khác ảnh chụp (trước khi khôi phục). `key`: như trong ảnh chụp (subsection URL đã băm); `''` = cả file. */
export interface ConfigDiff {
  file: string;
  scope: GitConfigScope;
  kind: GitConfigChangeKind;
  key: string;
  /** Giá trị mới (khoá thêm / đổi); bí mật chỉ có băm. */
  now?: GitConfigValue[];
}

/** Mô tả ngắn các thay đổi (không chứa bí mật: khoá đã che subsection URL, không có giá trị). */
export function describeGitConfigChanges(r: GitConfigEnforceResult): string {
  const restored = r.changes.every((c) => c.restored);
  const list = r.changes.map((c) => `${c.file}${c.scope === 'global' ? ' (toàn cục)' : ''}: ${c.key || '(cả file)'}`).join('; ');
  const how = restored
    ? 'đã khôi phục'
    : 'CHƯA khôi phục hết, dev cần tự xem (config toàn cục không tự khôi phục vì có thể do dev sửa; giá trị bí mật chỉ lưu băm; file bị xoá / ghi hỏng)';
  return `Cấu hình git bị đổi trong lúc agent chạy (${how}): ${list}${r.truncated ? ' (danh sách đã cắt bớt)' : ''}`;
}

/** `commondir` của gitdir đã sai ngay lúc chụp: từ chối chụp (cấu hình git đọc qua đó không tin được). */
export class GitConfigChangedError extends Error {
  readonly code = 'git_config_changed';
  readonly result: GitConfigEnforceResult;
  constructor(result: GitConfigEnforceResult) {
    super(describeGitConfigChanges(result));
    this.name = 'GitConfigChangedError';
    this.result = result;
  }
  get changes(): readonly GitConfigChange[] {
    return this.result.changes;
  }
  /** `true` = mọi thay đổi đã khôi phục. */
  get restored(): boolean {
    return this.result.changes.every((c) => c.restored);
  }
}

export const LIMITS = GIT_CONFIG_SNAPSHOT_LIMITS;

export const saltedHash = (salt: string, v: string): string => createHash('sha256').update(salt).update(v).digest('hex');

const valueKey = (v: GitConfigValue): string => (typeof v === 'string' ? `s:${v}` : `h:${v.sha256}`);
export const sameValue = (a: GitConfigValue, b: GitConfigValue): boolean => valueKey(a) === valueKey(b);

/** Kiểm trần của một file trước khi đưa vào ảnh chụp: vượt → `GitConfigLimitError` (không cắt bớt). */
export function assertFileWithinLimits(file: string, entries: Record<string, GitConfigValue[]>): void {
  const keys = Object.keys(entries);
  const tooLarge = (what: string): never => {
    throw new GitConfigLimitError(file, `Cấu hình git ${file} ${what}: không chụp được đủ để so sau bước agent, bước không chạy. Dọn bớt cấu hình rồi chạy lại.`);
  };
  if (keys.length > LIMITS.keys) tooLarge(`có ${keys.length} khoá nguy hiểm, quá trần ${LIMITS.keys}`);
  for (const k of keys) {
    const values = entries[k] ?? [];
    if (k.length > 1024) tooLarge(`có khoá dài hơn 1024 ký tự`);
    if (values.length > LIMITS.values) tooLarge(`có khoá ${k} với ${values.length} giá trị, quá trần ${LIMITS.values}`);
    if (values.some((v) => typeof v === 'string' && v.length > LIMITS.value)) tooLarge(`có giá trị của ${k} dài hơn ${LIMITS.value} ký tự`);
  }
}

export const diffId = (d: Pick<ConfigDiff, 'file' | 'key'>): string => `${d.file}\u0000${d.key}`;

/** Thay đổi theo schema contracts: `values` chỉ cho khoá thêm / đổi không bí mật; `restored` theo luật của schema (#245). */
export function toChange(d: ConfigDiff, left: ReadonlySet<string> | null): GitConfigChange {
  const secret = d.kind !== 'file' && d.kind !== 'commondir' && isSecretGitConfigKey(d.key);
  const restorable = d.scope === 'repo' && d.kind !== 'file' && !(secret && (d.kind === 'changed' || d.kind === 'removed'));
  const shown = (d.kind === 'added' || d.kind === 'changed') && !secret && d.now !== undefined && d.now.every((v) => typeof v === 'string');
  const values = shown ? (d.now as string[]).slice(0, LIMITS.values).map((v) => v.slice(0, LIMITS.value)) : [];
  return {
    file: d.file, scope: d.scope, kind: d.kind, key: d.key.slice(0, 1024),
    ...(values.length > 0 ? { values } : {}),
    restored: restorable && left !== null && !left.has(diffId(d)),
  };
}
