// Tập lệnh cần tin cậy (F12 R2, R2b; INV-21; ADR-014 §2 — chuyển từ `service-project` sang đây ở T-12-15): trích toàn bộ
// lệnh sẽ chạy trên máy (check `run` / `setup`, guard `run`, `pr.create`) từ `.aidev/` ở commit cấu hình, so với tập đã tin cậy.
import { CONFIG_FILES, configFileOf, type TrustCommand, type TrustDiff } from '@aidev/contracts';
import type { ConfigSnapshot } from './git-port.ts';
import { commandsHash, sortCommands } from './trust-hash.ts';
import { assertBranchName } from './branch-name.ts';

export interface TrustReview {
  configSha: string | null;
  files: string[];
  commands: TrustCommand[];
  commandsHash: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clip = (s: string, n: number) => s.slice(0, n);

/** Lệnh dạng argv (guard) hiển thị một dòng; phần có khoảng trắng / nháy được bọc nháy kép. */
export function argvText(run: unknown): string | null {
  if (typeof run === 'string') return run;
  if (Array.isArray(run) && run.every((a) => typeof a === 'string')) {
    return run.map((a: string) => (/[\s"]/.test(a) || a === '' ? JSON.stringify(a) : a)).join(' ');
  }
  return null;
}

/** Lệnh tạo PR của project (F10 R6e), chưa thế giá trị; dùng cả lúc trích để tin cậy lẫn lúc so trước khi chạy. */
export const prCommand = (create: readonly string[], file: string = CONFIG_FILES.project, env: readonly string[] = []): TrustCommand =>
  ({ kind: 'pr.create', name: 'pr.create', run: clip(argvText(create) ?? '', 8000), file, ...(env.length > 0 ? { env: [...env].sort() } : {}) });

/** Trích lệnh từ `checks.yaml` (02 §6.1), `guards.yaml` (02 §7.3) và `pr.create` của `project.yaml` (02 §12.1). Phần không đúng dạng bị bỏ qua. */
export function extractCommands(docs: readonly { path: string; data: unknown }[]): TrustCommand[] {
  const out: TrustCommand[] = [];
  for (const d of docs) {
    const file = clip(d.path, 260);
    if (configFileOf(d.path) === CONFIG_FILES.checks && isRecord(d.data) && isRecord(d.data.checks)) {
      for (const [name, c] of Object.entries(d.data.checks)) {
        if (!isRecord(c)) continue;
        if (typeof c.run === 'string') out.push({ kind: 'check.run', name: clip(name, 100), run: clip(c.run, 8000), file });
        if (typeof c.setup === 'string') out.push({ kind: 'check.setup', name: clip(name, 100), run: clip(c.setup, 8000), file });
      }
    }
    if (configFileOf(d.path) === CONFIG_FILES.guards && isRecord(d.data) && Array.isArray(d.data.guards)) {
      for (const g of d.data.guards) {
        const run = isRecord(g) ? argvText(g.run) : null;
        if (isRecord(g) && typeof g.name === 'string' && run !== null) out.push({ kind: 'guard.run', name: clip(g.name, 100), run: clip(run, 8000), file });
      }
    }
  }
  const project = docs.find((d) => configFileOf(d.path) === CONFIG_FILES.project);
  const pr = project?.data;
  const { create, env } = isRecord(pr) && isRecord(pr.pr) ? pr.pr : {};
  // `env` sai khuôn thì cả file sai schema và không tạo được session (R6b), nên ở đây chỉ cần không vượt trần.
  const names = Array.isArray(env) ? env.filter((n): n is string => typeof n === 'string' && n !== '').map((n) => clip(n, 100)).slice(0, 10) : [];
  if (Array.isArray(create) && create.length > 0 && create.every((a) => typeof a === 'string')) out.push(prCommand(create, project?.path, names));
  return sortCommands(out).slice(0, 500);
}

export function reviewOf(snap: ConfigSnapshot | null): TrustReview {
  const commands = snap ? extractCommands(snap.documents) : [];
  return { configSha: snap?.configSha ?? null, files: snap?.files.slice(0, 500) ?? [], commands, commandsHash: commandsHash(commands) };
}

/** Phần thông tin project quyết định commit cấu hình. */
export interface ConfigRefInput {
  remote: string | null;
  baseBranch: string | null;
  lastFetchAt: number | null;
  /**
   * Commit cấu hình đã chốt của session đang tạo (F10 R1, Q-F10-1: base chốt lúc tạo session = commit cấu hình, 02 §3.9).
   * Có → mọi file `.aidev/` của commit cấu hình đọc ở đúng commit này; bản nhóm vẫn là `origin/<baseBranch>`.
   */
  configAt?: string;
}

/**
 * Commit cấu hình (02 §3.9): commit đã chốt của session khi có (SHA, trả nguyên); ngoài session `origin/<base>` khi đã
 * fetch được, không thì branch base local, không thì HEAD.
 * Ngoài session luôn trả ref đầy đủ (`refs/remotes/origin/<b>`, `refs/heads/<b>`): tên ngắn `origin/main` bị branch hay tag local cùng
 * tên che (git tìm `refs/tags/`, `refs/heads/` trước `refs/remotes/`), đọc nhầm commit local (review #252).
 */
export function configRef(meta: ConfigRefInput): string {
  if (meta.configAt !== undefined) return meta.configAt;
  if (meta.baseBranch === null) return 'HEAD';
  if (meta.remote !== null && meta.lastFetchAt !== null) return remoteRef(meta.baseBranch);
  assertBranchName(meta.baseBranch);
  return `refs/heads/${meta.baseBranch}`;
}

/**
 * Ref đầy đủ của branch `b` trên `origin` (`refs/remotes/origin/<b>`); không dùng tên ngắn `origin/<b>` (bị ref local che).
 * `b` phải là tên branch hợp lệ (hoặc `HEAD` của remote): `main~1`, `main^` là biểu thức git, đọc ra commit khác → ném
 * `InvalidBranchNameError`, không đọc (review #261).
 */
export function remoteRef(b: string): string {
  if (b !== 'HEAD') assertBranchName(b);
  return `refs/remotes/origin/${b}`;
}

const cmdKey = (c: TrustCommand) => `${c.kind}\u0000${c.name}\u0000${c.file}`;

/** Diff tập lệnh hiện tại so với tập đã tin cậy (F12 R2b): thêm / đổi (`run` hay `env` khác) / bỏ. */
export function trustDiff(projectId: string, trusted: readonly TrustCommand[], current: readonly TrustCommand[]): TrustDiff {
  const before = new Map(trusted.map((c) => [cmdKey(c), c]));
  const after = new Map(current.map((c) => [cmdKey(c), c]));
  const added: TrustCommand[] = [];
  const changed: TrustDiff['changed'] = [];
  for (const [k, c] of after) {
    const b = before.get(k);
    if (!b) added.push(c);
    else if (b.run !== c.run || b.env?.join() !== c.env?.join()) changed.push({ before: b, after: c });
  }
  const removed = [...before].filter(([k]) => !after.has(k)).map(([, c]) => c);
  return { projectId, added, changed, removed };
}
