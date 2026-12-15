// Tin cậy project (F12 R2, R2b; INV-21): đọc `.aidev/` ở commit cấu hình qua cổng `ConfigReader`, trích toàn bộ lệnh
// sẽ chạy trên máy (check `run` / `setup`, guard `run`), so với tập đã tin cậy.
import type { TrustCommand, TrustDiff } from '@aidev/contracts';
import type { ProjectMeta } from './store.ts';
import { commandsHash, sortCommands } from './trust.ts';

/** `.aidev/` ở một commit: danh sách file + tài liệu YAML đã parse (engine-host parse; `data: undefined` = parse lỗi). */
export interface ConfigSnapshot {
  configSha: string;
  files: string[];
  documents: { path: string; data: unknown }[];
}

export interface ConfigReader {
  /** `ref` không có → null. */
  read(root: string, ref: string): Promise<ConfigSnapshot | null>;
}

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

/** Trích lệnh từ `checks.yaml` (02 §6.1) và `guards.yaml` (02 §7.3). Phần không đúng dạng bị bỏ qua. */
export function extractCommands(docs: readonly { path: string; data: unknown }[]): TrustCommand[] {
  const out: TrustCommand[] = [];
  for (const d of docs) {
    const file = clip(d.path, 260);
    if (d.path.endsWith('checks.yaml') && isRecord(d.data) && isRecord(d.data.checks)) {
      for (const [name, c] of Object.entries(d.data.checks)) {
        if (!isRecord(c)) continue;
        if (typeof c.run === 'string') out.push({ kind: 'check.run', name: clip(name, 100), run: clip(c.run, 8000), file });
        if (typeof c.setup === 'string') out.push({ kind: 'check.setup', name: clip(name, 100), run: clip(c.setup, 8000), file });
      }
    }
    if (d.path.endsWith('guards.yaml') && isRecord(d.data) && Array.isArray(d.data.guards)) {
      for (const g of d.data.guards) {
        const run = isRecord(g) ? argvText(g.run) : null;
        if (isRecord(g) && typeof g.name === 'string' && run !== null) out.push({ kind: 'guard.run', name: clip(g.name, 100), run: clip(run, 8000), file });
      }
    }
  }
  return sortCommands(out).slice(0, 500);
}

export function reviewOf(snap: ConfigSnapshot | null): TrustReview {
  const commands = snap ? extractCommands(snap.documents) : [];
  return { configSha: snap?.configSha ?? null, files: snap?.files.slice(0, 500) ?? [], commands, commandsHash: commandsHash(commands) };
}

/** Commit cấu hình ngoài session (02 §3.9): `origin/<base>` khi đã fetch được, không thì branch base local, không thì HEAD. */
export function configRef(meta: Pick<ProjectMeta, 'remote' | 'baseBranch' | 'lastFetchAt'>): string {
  if (meta.baseBranch === null) return 'HEAD';
  return meta.remote !== null && meta.lastFetchAt !== null ? `origin/${meta.baseBranch}` : meta.baseBranch;
}

const cmdKey = (c: TrustCommand) => `${c.kind}\u0000${c.name}\u0000${c.file}`;

/** Diff tập lệnh hiện tại so với tập đã tin cậy (F12 R2b): thêm / đổi (`run` khác) / bỏ. */
export function trustDiff(projectId: string, trusted: readonly TrustCommand[], current: readonly TrustCommand[]): TrustDiff {
  const before = new Map(trusted.map((c) => [cmdKey(c), c]));
  const after = new Map(current.map((c) => [cmdKey(c), c]));
  const added: TrustCommand[] = [];
  const changed: TrustDiff['changed'] = [];
  for (const [k, c] of after) {
    const b = before.get(k);
    if (!b) added.push(c);
    else if (b.run !== c.run) changed.push({ before: b, after: c });
  }
  const removed = [...before].filter(([k]) => !after.has(k)).map(([, c]) => c);
  return { projectId, added, changed, removed };
}
