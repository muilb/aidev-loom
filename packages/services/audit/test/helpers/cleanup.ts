// Dữ liệu cho test dọn dữ liệu (T-13-10, T-13-11): session đã kết thúc, tệp lượt trong thư mục tạm, provider giả.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AuditKeyring, CleanupPlan } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach } from 'vitest';
import type { CleanupPorts } from '../../src/index.ts';

export const DAY = 24 * 60 * 60 * 1000;
export const NOW = 1_800_000_000_000;

let env: KernelEnv | undefined;
const dirs: string[] = [];
afterEach(() => {
  env?.close();
  env = undefined;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

export function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev dọn '));
  dirs.push(d);
  return d;
}

/** Id 26 ký tự hợp lệ cho tên tệp lượt, tăng dần theo `n`. */
export const id = (prefix: string, n: number) => `01JF${prefix}${String(n).padStart(22 - prefix.length, '0')}`;

export interface SessionSeed {
  state?: string;
  endedDaysAgo?: number | null;
  pinned?: boolean;
  resumable?: boolean;
  /** Lượt: `sdk` = id phiên SDK, `file` = nội dung tệp lượt. */
  turns?: { sdk?: string | null; provider?: string; file?: string; gz?: string }[];
}

export function setup(home = tmp(), keyring?: AuditKeyring | null) {
  const e = kernelEnv(keyring === undefined ? {} : { keyring });
  env = e;
  e.setNow(NOW);
  e.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)").run();
  let n = 0;
  const add = (o: SessionSeed = {}): string => {
    n += 1;
    const sid = id('S', n);
    const run = id('R', n);
    const ended = o.endedDaysAgo === undefined ? 10 : o.endedDaysAgo;
    e.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, resumable, pinned, created_at, updated_at, ended_at)
      VALUES (?, ?, 'h1', 't', '{}', ?, ?, ?, 0, 0, ?)`).run(sid, n, o.state ?? 'succeeded', o.resumable ? 1 : 0, o.pinned ? 1 : 0, ended === null ? null : NOW - ended * DAY);
    e.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'a', 1, 1, 'passed')").run(run, sid);
    (o.turns ?? []).forEach((t, i) => {
      e.db.prepare('INSERT INTO agent_turns (id, step_run_id, provider, sdk_session_id) VALUES (?, ?, ?, ?)').run(id('T', n * 1000 + i), run, t.provider ?? 'claude', t.sdk ?? null);
      const dir = path.join(home, 'sessions', sid, 'transcript');
      fs.mkdirSync(dir, { recursive: true });
      if (t.file !== undefined) fs.writeFileSync(path.join(dir, `${run}-${i + 1}.jsonl`), t.file);
      if (t.gz !== undefined) fs.writeFileSync(path.join(dir, `${run}-${i + 1}.jsonl.gz`), t.gz);
    });
    return sid;
  };
  const retention = (days: number, enabled = true) =>
    e.db.prepare("INSERT INTO settings (key, value_json) VALUES ('retention', ?)").run(JSON.stringify({ purgeTranscripts: { enabled, days } }));
  return { e, home, add, retention };
}

/** Provider giả: id → số byte trên đĩa; ghi lại mọi danh sách được hỏi, xoá thì lỗi (bản xem trước không được xoá). */
export function sessionFiles(sizes: Record<string, number>) {
  const asked: (readonly string[])[] = [];
  return {
    asked,
    sessionFilesSize: (ids: readonly string[]) => {
      asked.push(ids);
      return Promise.resolve({ bytes: ids.reduce((sum, i) => sum + (sizes[i] ?? 0), 0) });
    },
    deleteSessionFiles: (_ids: readonly string[]): Promise<{ deleted: number }> => Promise.reject(new Error('xem trước không được xoá')),
  };
}

export const providers = (map: Record<string, ReturnType<typeof sessionFiles>>): NonNullable<CleanupPorts['providers']> => ({ get: (k) => map[k] });
export const kind = (p: Pick<CleanupPlan, 'kinds'>, k: string) => p.kinds.find((x) => x.kind === k);

/** Ảnh chụp cây thư mục: đường dẫn → nội dung. */
export function tree(dir: string): Record<string, string> {
  return Object.fromEntries(
    fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
      .map((d) => path.join(d.parentPath, d.name)).sort().map((f) => [f, fs.readFileSync(f, 'utf8')]),
  );
}
