// INV-21 phía engine lúc chạy (F08 R1c, F12 R2b; T-08-12): ngay trước khi chạy một lệnh khai trong `.aidev/` (check `run` /
// `setup`, guard `run`) so lại đúng nội dung lệnh với tập đã tin cậy ghi trong snapshot của session (02 §3.10), bằng phép so
// tin cậy của T-12-15 (`trustDiff`). Tập trong snapshot chốt lúc tạo session → tin cậy lại giữa chừng không đổi session đang
// chạy (INV-04). Không biết tập đã tin cậy (snapshot cũ, chưa nối) → coi như chưa tin cậy: không chạy (fail-closed).
import { type CheckDef, type ChecksRunner, type GuardDef, type TrustCommand, type TrustDiff, UNTRUSTED_COMMAND, type UntrustedCommand } from '@aidev/contracts';
import { CHECKS_YAML, GUARDS_YAML } from './files.ts';
import { argvText, trustDiff } from './trust-commands.ts';

/** Tập lệnh đã tin cậy của một snapshot; null = không biết (snapshot không ghi / không đọc được). */
export type TrustedOf = (snapshotHash: string) => readonly TrustCommand[] | null;

/**
 * Bước gặp lệnh chưa tin cậy: bước `check` (T-08-05) bắt lỗi này → `failed: config_error` kèm `diff` (không phải lỗi API
 * `trust_required`, lỗi đó chỉ ở cổng tạo session T-12-18). Dạng `UntrustedCommand` của contracts; bước nhận biết bằng
 * `isUntrustedCommand` (package `steps` không import gói dịch vụ nào).
 */
export class UntrustedCommandError extends Error implements UntrustedCommand {
  readonly code = UNTRUSTED_COMMAND;
  readonly diff: UntrustedCommand['diff'];
  constructor(diff: UntrustedCommand['diff']) {
    super(`Lệnh trong .aidev/ chưa được tin cậy: ${[...diff.added, ...diff.changed.map((c) => c.after)].map((c) => `${c.kind} ${c.name}`).join(', ')}`);
    this.name = 'UntrustedCommandError';
    this.diff = diff;
  }
}

export interface RuntimeTrust {
  /** Lệnh có trong tập đã tin cậy của snapshot với đúng `run` (kind, name, file, run, env). */
  isTrusted(snapshotHash: string, command: TrustCommand): boolean;
  /** Diff các lệnh chưa tin cậy trong `commands` (thêm / đổi; bỏ không tính); null = mọi lệnh đã tin cậy. */
  untrusted(snapshotHash: string, projectId: string, commands: readonly TrustCommand[]): TrustDiff | null;
  /** Như `untrusted`, có lệnh chưa tin cậy → ném `UntrustedCommandError`. */
  assertTrusted(snapshotHash: string, projectId: string, commands: readonly TrustCommand[]): void;
}

/**
 * Khoảng trắng đầu / cuối không đổi nghĩa lệnh: `CheckDef` đã `trim` (schema contracts) còn tập tin cậy giữ nguyên chuỗi
 * YAML (khối `|` có xuống dòng cuối). Mọi ký tự khác so đúng từng byte.
 */
const norm = (c: TrustCommand): TrustCommand => ({ ...c, run: c.run.trim() });

export function createRuntimeTrust(trustedOf: TrustedOf): RuntimeTrust {
  const read = (hash: string): readonly TrustCommand[] => {
    try {
      return trustedOf(hash)?.map(norm) ?? [];
    } catch {
      return [];
    }
  };
  const untrusted = (hash: string, projectId: string, commands: readonly TrustCommand[]): TrustDiff | null => {
    const d = trustDiff(projectId, read(hash), commands.map(norm));
    return d.added.length === 0 && d.changed.length === 0 ? null : { ...d, removed: [] };
  };
  return {
    isTrusted: (hash, command) => untrusted(hash, 'p', [command]) === null,
    untrusted,
    assertTrusted(hash, projectId, commands) {
      const d = untrusted(hash, projectId, commands);
      if (d) throw new UntrustedCommandError(d);
    },
  };
}

/** Lệnh sẽ chạy của một check (`setup` trước `run`), cùng dạng `extractCommands` trích từ file checks; `file` = file đã đọc, vắng = `checks.yaml`. */
export function checkCommands({ file = CHECKS_YAML, ...def }: Pick<CheckDef, 'name' | 'run' | 'setup' | 'file'>): TrustCommand[] {
  const out: TrustCommand[] = [];
  if (def.setup !== undefined) out.push({ kind: 'check.setup', name: def.name, run: def.setup, file });
  out.push({ kind: 'check.run', name: def.name, run: def.run, file });
  return out;
}

/** Lệnh của một guard khai trong `.aidev/`; `file` = file đã đọc, vắng = `guards.yaml` (guard cấp app không cần tin cậy, không gọi hàm này). */
export function guardCommand(def: Pick<GuardDef, 'name' | 'run'> & { file?: string }): TrustCommand {
  return { kind: 'guard.run', name: def.name, run: argvText(def.run) ?? '', file: def.file ?? GUARDS_YAML };
}

/**
 * `ctx.checks` có kiểm tin cậy: trước mỗi lần chạy so `setup` / `run` của check với tập đã tin cậy của snapshot; chưa tin
 * cậy → ném `UntrustedCommandError`, không gọi `inner` (không chạy gì).
 */
export function trustedChecksRunner(inner: ChecksRunner, trust: RuntimeTrust, snapshotHash: string): ChecksRunner {
  return {
    run(req, signal) {
      try {
        trust.assertTrusted(snapshotHash, req.projectId, checkCommands(req.def));
      } catch (err) {
        return Promise.reject(err);
      }
      return inner.run(req, signal);
    },
  };
}
