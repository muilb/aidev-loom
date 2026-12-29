// Logic thuần của màn tin cậy (F12 R2, R2b; INV-21): bản đang hiện, chỗ dữ liệu không đủ để duyệt, phần khác nhau của lệnh.
import type { ApiError, ProjectConfigOutput, TrustCommand, TrustInfo } from '@aidev/contracts';

/** Trần của `TrustCommand.run` và số lệnh trong contracts: engine cắt ở đúng trần, nên chạm trần = có thể còn phần không thấy. */
export const RUN_LIMIT = 8000;
export const COMMANDS_LIMIT = 500;

/** Bản đang hiện = đúng hai hash mà `project.trust` gửi lại. */
export const trustVersion = (i: Pick<TrustInfo, 'configSha' | 'commandsHash'>): string => `${i.configSha ?? '-'}:${i.commandsHash}`;

/** Lệnh có thể bị cắt (chuỗi dài hoặc quá nhiều lệnh) → không cho tin cậy thứ người dùng không đọc được hết. */
export function isTruncated(i: Pick<TrustInfo, 'commands'>): boolean {
  return i.commands.length >= COMMANDS_LIMIT || i.commands.some((c) => c.run.length >= RUN_LIMIT);
}

/** Có hai lệnh cùng loại, tên, file: diff của engine ghép theo bộ ba này nên chỉ thấy lệnh cuối. */
export function hasDuplicates(commands: readonly TrustCommand[]): boolean {
  return new Set(commands.map((c) => JSON.stringify([c.kind, c.name, c.file]))).size !== commands.length;
}

/** Vì sao diff không đủ để dựa vào (chỉ khi cần tin cậy lại); null = diff dùng được. */
export function diffProblem(i: Pick<TrustInfo, 'state' | 'commands' | 'diff'>): 'missing' | 'empty' | 'duplicate' | null {
  if (i.state !== 'needs_retrust') return null;
  if (!i.diff) return 'missing';
  if (hasDuplicates(i.commands)) return 'duplicate';
  return i.diff.added.length + i.diff.changed.length + i.diff.removed.length === 0 ? 'empty' : null;
}

export type GuardSource = ProjectConfigOutput['guards']['items'][number]['source'];

/** Nơi khai của guard đang hiện (T-12-50: guard chỉ có ở bản nhóm); bản nhóm thắng khi trùng tên nên chỉ cần so tên. */
export function guardSource(command: TrustCommand, config: Pick<ProjectConfigOutput, 'guards'> | undefined): GuardSource | null {
  if (command.kind !== 'guard.run') return null;
  return config?.guards.items.find((g) => g.name === command.name)?.source ?? null;
}

/** Engine không đọc được `.aidev/guards.yaml` của bản nhóm → không cho xem / tin cậy (INV-21); null = lỗi khác. */
export function teamUnreadable(e: Pick<ApiError, 'reason'> | null): 'team_ref_missing' | 'team_config_invalid' | null {
  return e?.reason === 'team_ref_missing' || e?.reason === 'team_config_invalid' ? e.reason : null;
}

export interface ChangeParts {
  head: string;
  before: string;
  after: string;
  tail: string;
}

/** Phần khác nhau giữa lệnh cũ và mới (bỏ đoạn đầu và đoạn cuối giống nhau), theo code point. Ghép lại đủ nguyên văn hai lệnh. */
export function changeParts(before: string, after: string): ChangeParts {
  const a = Array.from(before);
  const b = Array.from(after);
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a[start] === b[start]) start++;
  let end = 0;
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return {
    head: a.slice(0, start).join(''),
    before: a.slice(start, a.length - end).join(''),
    after: b.slice(start, b.length - end).join(''),
    tail: a.slice(a.length - end).join(''),
  };
}
