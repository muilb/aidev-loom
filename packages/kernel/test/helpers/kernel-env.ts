// Môi trường test cho module luồng B: DB `node:sqlite` với các bảng của migration 001 + 002 mà module cần (chép đúng cột,
// kernel không được import adapters/store — 01 §3.1), event log thật, router giả gọi handler như engine-host
// (validate input / output bằng schema contracts).
import { DatabaseSync } from 'node:sqlite';
import {
  ApiFailure, apiEndpoint, type ApiError, type ApiInput, type ApiName, type ApiOutput, type AuditKeyring, type Db, type DbStatement,
  type DomainEventView,
} from '@aidev/contracts';
import { createEventBus, createEventLog } from '../../src/events/index.ts';
import type { ApiHandler, KernelRouter, KernelServices } from '../../src/services.ts';
import type { ProviderRegistry } from '../../src/provider-registry.ts';

const DDL = `
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, settings_json TEXT);
CREATE TABLE workflow_snapshots (
  hash TEXT PRIMARY KEY, workflow_json TEXT NOT NULL, policy_json TEXT, agents_json TEXT, memory_versions_json TEXT,
  memory_config_json TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, project_id TEXT REFERENCES projects(id), parent_id TEXT REFERENCES sessions(id),
  workflow_snapshot TEXT NOT NULL REFERENCES workflow_snapshots(hash), title TEXT NOT NULL, request TEXT, params_json TEXT NOT NULL,
  state TEXT NOT NULL, state_reason TEXT, waiting_for TEXT, resumable INTEGER NOT NULL DEFAULT 0, current_step_id TEXT,
  iteration INTEGER NOT NULL DEFAULT 1, budget_json TEXT, usage_json TEXT, pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER,
  archived_at INTEGER -- migration 016
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, session_id TEXT REFERENCES sessions(id), type TEXT NOT NULL,
  actor TEXT NOT NULL, payload_json TEXT NOT NULL, key_id TEXT NOT NULL, hash_prev TEXT NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL
);
CREATE TABLE step_runs (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), step_id TEXT NOT NULL, attempt INTEGER NOT NULL,
  iteration INTEGER NOT NULL, cause TEXT, cause_step_run_id TEXT REFERENCES step_runs(id), state TEXT NOT NULL, started_at INTEGER,
  ended_at INTEGER, output_json TEXT, reason TEXT, head_before TEXT, head_after TEXT, checked_sha TEXT
);
CREATE TABLE agent_turns (
  id TEXT PRIMARY KEY, step_run_id TEXT NOT NULL REFERENCES step_runs(id), provider TEXT NOT NULL, model TEXT, sdk_session_id TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cache_read INTEGER, cache_write INTEGER, transcript_path TEXT, started_at INTEGER,
  ended_at INTEGER, error_code TEXT,
  cost_usd_estimate REAL, compactions INTEGER NOT NULL DEFAULT 0 -- migration 002
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE INDEX sessions_project_updated ON sessions(project_id, updated_at);
CREATE INDEX sessions_parent ON sessions(parent_id);
`;

export interface TestDb extends Db {
  raw: DatabaseSync;
}

export function openKernelDb(): TestDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec(DDL);
  let depth = 0;
  return {
    raw,
    exec: (sql) => void raw.exec(sql),
    prepare: (sql) => raw.prepare(sql) as unknown as DbStatement,
    tx<T>(fn: () => T): T {
      const sp = `sp${depth}`;
      raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
      depth++;
      try {
        const r = fn();
        depth--;
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
        return r;
      } catch (err) {
        depth--;
        raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw err;
      }
    },
    close: () => raw.close(),
  };
}

export const TEST_KEYRING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: '11'.repeat(32) }] };

export interface KernelEnv {
  db: TestDb;
  services: KernelServices;
  router: KernelRouter;
  /** Event đã commit, theo thứ tự. */
  events: DomainEventView[];
  published: { topic: string; events: unknown[] }[];
  /** Gọi API như client: validate input → handler → validate output; lỗi → `{error}`. */
  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>>;
  callError(name: ApiName, input: unknown): Promise<ApiError>;
  setNow(t: number): void;
  close(): void;
}

export function kernelEnv(opts: { keyring?: AuditKeyring | null; providers?: ProviderRegistry } = {}): KernelEnv {
  const db = openKernelDb();
  const bus = createEventBus();
  const events: DomainEventView[] = [];
  bus.subscribe((evs) => events.push(...evs));
  let t = 1_700_000_000_000;
  const now = () => t;
  const log = createEventLog({ db, keyring: opts.keyring === undefined ? TEST_KEYRING : opts.keyring, bus, now });
  // `providers`: trường engine-host sẽ thêm vào KernelServices (PR nối dây luồng A).
  const services = { db, events: log, bus, now, ...(opts.providers ? { providers: opts.providers } : {}) } as KernelServices;
  const handlers = new Map<string, ApiHandler<ApiName>>();
  const published: { topic: string; events: unknown[] }[] = [];
  const router: KernelRouter = {
    services,
    handle(name, handler) {
      if (handlers.has(name)) throw new Error(`đăng ký trùng ${name}`);
      handlers.set(name, handler as unknown as ApiHandler<ApiName>);
    },
    publish(topic, evs) {
      published.push({ topic, events: [...evs] });
    },
  };

  async function invoke(name: ApiName, input: unknown): Promise<{ ok: true; output: unknown } | { ok: false; error: ApiError }> {
    const ep = apiEndpoint(name);
    const h = handlers.get(name);
    if (!ep || !h) throw new Error(`chưa đăng ký ${name}`);
    const parsed = ep.input.safeParse(input);
    if (!parsed.success) return { ok: false, error: { code: 'invalid_input', message: parsed.error.message } };
    try {
      const out = await h(parsed.data as never, { requestId: 'test' });
      return { ok: true, output: ep.output.parse(out) };
    } catch (err) {
      if (err instanceof ApiFailure) return { ok: false, error: err.error };
      throw err;
    }
  }

  return {
    db, services, router, events, published,
    async call(name, input) {
      const r = await invoke(name, input);
      if (!r.ok) throw new ApiFailure(r.error);
      return r.output as never;
    },
    async callError(name, input) {
      const r = await invoke(name, input);
      if (r.ok) throw new Error(`${name} không lỗi`);
      return r.error;
    },
    setNow: (v) => void (t = v),
    close: () => db.close(),
  };
}
