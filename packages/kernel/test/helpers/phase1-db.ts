// DB Phase 1 cho test kernel bằng `node:sqlite`, dùng ĐÚNG SQL của các migration (001, 002…): đọc văn bản tệp migration
// (không import — kernel không được phụ thuộc adapters/store, 01 §3.1) để bảng trong test không lệch bảng thật.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { AuditKeyring, DbStatement, DomainEventView } from '@aidev/contracts';
import { createEventBus, createEventLog } from '@aidev/event-log';
import type { KernelRouter, KernelServices } from '../../src/services.ts';
import type { TestDb } from '@aidev/event-log/testing';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../adapters/store/src/migrations/', import.meta.url));

/**
 * SQL của mọi tệp `NNN_*.ts` theo thứ tự số: mọi khối `/* sql *\/ \`…\`` của tệp, theo thứ tự xuất hiện (003 ghép
 * nhiều khối đúng thứ tự khai báo).
 */
function migrationSql(): string {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_.*\.ts$/.test(f)).sort();
  return files
    .map((f) => {
      const blocks = [...fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8').matchAll(/\/\* sql \*\/ `([\s\S]*?)`/g)].map((m) => m[1] ?? '');
      if (blocks.length === 0 || blocks.some((b) => b.trim() === '')) throw new Error(`không đọc được SQL migration ${f}`);
      return blocks.join('\n');
    })
    .join('\n');
}

export function openPhase1Db(): TestDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec(migrationSql());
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
    close: () => {
      if (raw.isOpen) raw.close();
    },
  };
}

export const TEST_KEYRING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: '11'.repeat(32) }] };

export interface Published {
  topic: string;
  events: unknown[];
}

export interface Harness {
  db: TestDb;
  services: KernelServices;
  router: KernelRouter;
  handlers: Map<string, (input: unknown, ctx: { requestId: string }) => unknown>;
  published: Published[];
  committed: DomainEventView[];
  clock: { t: number };
  call<T = unknown>(name: string, input: unknown): Promise<T>;
}

/** Router giả: giữ handler, ghi lại push; `call` chạy handler với input đã parse bằng schema của contract. */
export function harness(opts: { keyring?: AuditKeyring | null } = {}): Harness {
  const db = openPhase1Db();
  const bus = createEventBus();
  const committed: DomainEventView[] = [];
  bus.subscribe((evs) => committed.push(...evs));
  const clock = { t: 1_700_000_000_000 };
  const now = () => clock.t;
  const events = createEventLog({ db, keyring: opts.keyring === undefined ? TEST_KEYRING : opts.keyring, bus, now });
  const services: KernelServices = { db, events, bus, now };
  const handlers = new Map<string, (input: unknown, ctx: { requestId: string }) => unknown>();
  const published: Published[] = [];
  const router: KernelRouter = {
    services,
    handle(name, h) {
      if (handlers.has(name)) throw new Error(`trùng handler ${name}`);
      handlers.set(name, h as (input: unknown, ctx: { requestId: string }) => unknown);
    },
    publish(topic, evs) {
      published.push({ topic, events: [...evs] });
    },
  };
  return {
    db, services, router, handlers, published, committed, clock,
    async call<T>(name: string, input: unknown): Promise<T> {
      const h = handlers.get(name);
      if (!h) throw new Error(`chưa có handler ${name}`);
      const { apiEndpoint } = await import('@aidev/contracts');
      const ep = apiEndpoint(name as never);
      if (!ep) throw new Error(`không có endpoint ${name}`);
      const out = await h(ep.input.parse(input), { requestId: 'test' });
      return ep.output.parse(out) as T;
    },
  };
}
