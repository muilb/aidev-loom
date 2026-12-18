// Helper test hiệu năng của service-audit (T-13-04, T-13-07; plan F13 §8 "Đo bộ nhớ"): DB SQLite là file trong thư mục tạm
// (không `:memory:` — DB trong RAM tính vào bộ nhớ tiến trình), dựng nhanh chuỗi event đã niêm phong bằng khoá test theo lô
// 10 000 dòng mỗi transaction (không qua `emit` từng event), router tối giản như engine-host, và bộ lấy mẫu bộ nhớ sau GC.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import v8 from 'node:v8';
import vm from 'node:vm';
import {
  apiEndpoint, type ApiInput, type ApiName, type ApiOutput, type AuditKeyring, type Db, type DbStatement, GENESIS_HASH,
} from '@aidev/contracts';
import { computeHash, computeMac, createEventBus, createEventLog, type ApiHandler, type KernelRouter, type KernelServices } from '@aidev/kernel';

/** Cột như migration 001 (bảng cần cho `audit.verify` / `audit.export`) + index của `events` ở 001 và 003. */
const DDL = `
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, settings_json TEXT);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, project_id TEXT REFERENCES projects(id), parent_id TEXT, workflow_snapshot TEXT NOT NULL,
  title TEXT NOT NULL, request TEXT, params_json TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, session_id TEXT REFERENCES sessions(id), type TEXT NOT NULL,
  actor TEXT NOT NULL, payload_json TEXT NOT NULL, key_id TEXT NOT NULL, hash_prev TEXT NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL
);
`;
/** Index của `events` (migration 001, 003): tạo sau khi dựng xong dữ liệu cho nhanh. */
const INDEXES = `
CREATE INDEX IF NOT EXISTS events_session_id ON events(session_id, id);
CREATE INDEX IF NOT EXISTS events_type_id ON events(type, id);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
`;

export const PERF_KEYRING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: '22'.repeat(32) }] };
const T0 = 1_700_000_000_000;

export function tmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `aidev ${prefix} `));
}

function wrapDb(raw: DatabaseSync): Db {
  let depth = 0;
  return {
    exec: (sql) => void raw.exec(sql),
    prepare: (sql) => raw.prepare(sql) as unknown as DbStatement,
    tx<T>(fn: () => T): T {
      raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT sp${depth}`);
      depth++;
      try {
        const r = fn();
        depth--;
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE sp${depth}`);
        return r;
      } catch (err) {
        depth--;
        raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO sp${depth}; RELEASE sp${depth}`);
        throw err;
      }
    },
    close: () => raw.close(),
  };
}

export interface SeedOptions {
  count: number;
  /** Số ký tự đệm trong payload mỗi event (mặc định 200: cỡ một event thường của Phase 2). */
  pad?: number;
  /** Event thứ `i` (0-based) thuộc session nào; `null` = event hệ thống. */
  sessionOf?: (i: number) => string | null;
}

/**
 * Ghi `count` dòng `events` đã niêm phong (hash nối chuỗi + MAC bằng khoá test `PERF_KEYRING`), lô 10 000 dòng mỗi
 * transaction. Chuỗi hợp lệ để `EventLog` ghi tiếp được (`audit_exported`).
 */
export function seedSealedEvents(raw: DatabaseSync, o: SeedOptions): void {
  const key = Buffer.from(PERF_KEYRING.keys[0]?.keyHex ?? '', 'hex');
  const keyId = PERF_KEYRING.activeKeyId;
  const pad = 'x'.repeat(o.pad ?? 200);
  const ins = raw.prepare('INSERT INTO events (id, ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  let hashPrev = GENESIS_HASH;
  raw.exec('PRAGMA synchronous = OFF');
  for (let start = 0; start < o.count; start += 10_000) {
    raw.exec('BEGIN');
    for (let i = start; i < Math.min(o.count, start + 10_000); i++) {
      const base = {
        id: i + 1, ts: T0 + i, sessionId: o.sessionOf?.(i) ?? null, type: 'project_updated', actor: 'user',
        payloadJson: JSON.stringify({ projectId: 'p', changes: { i, note: pad } }), keyId, hashPrev,
      };
      const hash = computeHash(base);
      ins.run(base.id, base.ts, base.sessionId, base.type, base.actor, base.payloadJson, keyId, hashPrev, hash, computeMac(key, hash));
      hashPrev = hash;
    }
    raw.exec('COMMIT');
  }
  raw.exec(INDEXES);
  raw.exec('PRAGMA synchronous = NORMAL');
}

export interface PerfEnv {
  dir: string;
  raw: DatabaseSync;
  services: KernelServices;
  router: KernelRouter;
  /** Mọi event đẩy qua topic (theo thứ tự). */
  published: { topic: string; events: unknown[] }[];
  /** Gọi bên cạnh mỗi lần router đẩy topic (lấy mẫu bộ nhớ tại mỗi lần báo tiến độ). */
  onPublish: (() => void) | null;
  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>>;
  close(): void;
}

/** DB file `events.db` trong thư mục tạm mới + event log thật (khoá test) + router gọi handler như engine-host. */
export function perfEnv(prefix: string): PerfEnv {
  const dir = tmpDir(prefix);
  const raw = new DatabaseSync(path.join(dir, 'events.db'));
  raw.exec('PRAGMA journal_mode = WAL');
  raw.exec(DDL);
  const db = wrapDb(raw);
  const bus = createEventBus();
  const services = { db, events: createEventLog({ db, keyring: PERF_KEYRING, bus, now: () => Date.now() }), bus, now: () => Date.now() } as KernelServices;
  const handlers = new Map<string, ApiHandler<ApiName>>();
  const env: PerfEnv = {
    dir, raw, services, published: [], onPublish: null,
    router: {
      services,
      handle(name, h) {
        handlers.set(name, h as unknown as ApiHandler<ApiName>);
      },
      publish(topic, evs) {
        env.published.push({ topic, events: [...evs] });
        env.onPublish?.();
      },
    },
    async call(name, input) {
      const ep = apiEndpoint(name);
      const h = handlers.get(name);
      if (!ep || !h) throw new Error(`chưa đăng ký ${name}`);
      return ep.output.parse(await h(ep.input.parse(input) as never, { requestId: 'perf' })) as never;
    },
    close() {
      raw.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return env;
}

const gc = (() => {
  v8.setFlagsFromString('--expose-gc');
  return vm.runInNewContext('gc') as () => void;
})();

export interface MemoryPeak {
  /** Đỉnh `heapUsed + external + arrayBuffers` trừ mốc (byte). */
  heap: number;
  /** Đỉnh `rss` trừ mốc (byte). */
  rss: number;
  samples: number;
}

const heapOf = (m: NodeJS.MemoryUsage) => m.heapUsed + m.external + m.arrayBuffers;

/**
 * Lấy mốc sau GC, rồi lấy mẫu mỗi 25 ms (`setInterval`, chỉ chạy được khi job nhường event loop) và mỗi lần gọi
 * `sample()`; `stop()` trả đỉnh trừ mốc.
 */
export function memorySampler() {
  gc();
  gc();
  const base = process.memoryUsage();
  let heap = 0;
  let rss = 0;
  let samples = 0;
  const sample = () => {
    const m = process.memoryUsage();
    heap = Math.max(heap, heapOf(m) - heapOf(base));
    rss = Math.max(rss, m.rss - base.rss);
    samples++;
  };
  const timer = setInterval(sample, 25);
  return {
    sample,
    stop(): MemoryPeak {
      clearInterval(timer);
      sample();
      return { heap, rss, samples };
    },
  };
}

export const MB = 1024 * 1024;
