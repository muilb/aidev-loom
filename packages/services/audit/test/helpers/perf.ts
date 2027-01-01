// Helper test hiệu năng của service-audit (T-13-04, T-13-07; plan F13 §8 "Đo bộ nhớ"): DB SQLite là file trong thư mục tạm
// (không `:memory:` — DB trong RAM tính vào bộ nhớ tiến trình), bảng dựng bằng SQL thật của các migration; dựng nhanh
// chuỗi event đã niêm phong bằng khoá test theo lô 10 000 dòng mỗi transaction (không qua `emit` từng event); router tối
// giản như engine-host; bộ lấy mẫu bộ nhớ sau GC.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import vm from 'node:vm';
import {
  apiEndpoint, type ApiInput, type ApiName, type ApiOutput, type AuditKeyring, type Db, type DbStatement, GENESIS_HASH,
} from '@aidev/contracts';
import { computeHash, computeMac, createEventBus, createEventLog, type ApiHandler, type KernelRouter, type KernelServices } from '@aidev/kernel';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../../adapters/store/src/migrations/', import.meta.url));

/**
 * SQL thật của mọi migration `NNN_*.ts` (đọc văn bản tệp như `openPhase1Db` của kernel — service không import
 * adapters/store): bảng, index, trigger giống DB của engine.
 */
function migrationSql(): string {
  return fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_.*\.ts$/.test(f)).sort()
    .flatMap((f) => [...fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8').matchAll(/\/\* sql \*\/ `([\s\S]*?)`/g)].map((m) => m[1] ?? ''))
    .join('\n');
}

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
  /** Loại và actor của event thứ `i` (mặc định `project_updated` / `user`). */
  typeOf?: (i: number) => string;
  actorOf?: (i: number) => string;
}

/** `ts` của event thứ `i`: cách nhau 1 s từ `T0`. */
export const tsOf = (i: number): number => T0 + i * 1000;

/**
 * Ghi `count` dòng `events` đã niêm phong (hash nối chuỗi + MAC bằng khoá test `PERF_KEYRING`), lô 10 000 dòng mỗi
 * transaction. Chuỗi hợp lệ để `EventLog` ghi tiếp được (`audit_exported`).
 */
export function seedSealedEvents(raw: DatabaseSync, o: SeedOptions): void {
  if ((raw.prepare('SELECT COUNT(*) AS n FROM events').get()?.['n'] ?? 0) !== 0) throw new Error('seedSealedEvents cần bảng events rỗng');
  // Bỏ index của `events` trong lúc dựng rồi tạo lại đúng câu lệnh của migration (nhanh hơn chèn vào index từng dòng).
  const indexes = raw.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' AND sql IS NOT NULL").all() as { name: string; sql: string }[];
  for (const ix of indexes) raw.exec(`DROP INDEX ${ix.name}`);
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
        id: i + 1, ts: tsOf(i), sessionId: o.sessionOf?.(i) ?? null, type: o.typeOf?.(i) ?? 'project_updated', actor: o.actorOf?.(i) ?? 'user',
        payloadJson: JSON.stringify({ projectId: 'p', changes: { i, note: pad } }), keyId, hashPrev,
      };
      const hash = computeHash(base);
      ins.run(base.id, base.ts, base.sessionId, base.type, base.actor, base.payloadJson, keyId, hashPrev, hash, computeMac(key, hash));
      hashPrev = hash;
    }
    raw.exec('COMMIT');
  }
  for (const ix of indexes) raw.exec(ix.sql);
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
  raw.exec(migrationSql());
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
  /** Đỉnh `heapUsed + external + arrayBuffers` trừ mốc (byte). Mẫu vượt trần thì tính phần còn lại sau GC. */
  heap: number;
  /** Đỉnh `rss` trừ mốc (byte). */
  rss: number;
  samples: number;
  /** Số mẫu vượt trần phải gọi GC rồi đo lại. */
  rechecks: number;
}

const heapOf = (m: NodeJS.MemoryUsage) => m.heapUsed + m.external + m.arrayBuffers;

/**
 * Lấy mốc sau GC, rồi lấy mẫu mỗi 25 ms (`setInterval`, chỉ chạy được khi job nhường event loop) và mỗi lần gọi
 * `sample()`; `stop()` trả đỉnh trừ mốc.
 *
 * `heapUsed` gồm cả rác chưa dọn, và máy bận thì V8 dọn muộn: cùng một bản xuất đo được 31–54 MB, trong khi phần thật sự giữ dưới 7 MB (T-13-29). Nên
 * mẫu vượt `limit` thì gọi GC rồi đo lại: còn vượt mới là code giữ bộ nhớ. Dưới trần thì không gọi, để `rss` là số tự nhiên.
 */
export function memorySampler(limit: number) {
  gc();
  gc();
  const base = process.memoryUsage();
  let heap = 0;
  let rss = 0;
  let samples = 0;
  let rechecks = 0;
  const grown = (m: NodeJS.MemoryUsage) => heapOf(m) - heapOf(base);
  const sample = () => {
    const m = process.memoryUsage();
    let now = grown(m);
    if (now >= limit) {
      gc();
      rechecks++;
      now = grown(process.memoryUsage());
    }
    heap = Math.max(heap, now);
    rss = Math.max(rss, m.rss - base.rss);
    samples++;
  };
  const timer = setInterval(sample, 25);
  return {
    sample,
    stop(): MemoryPeak {
      clearInterval(timer);
      sample();
      return { heap, rss, samples, rechecks };
    },
  };
}

export const MB = 1024 * 1024;
