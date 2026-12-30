// DB cho test `service-findings` bằng `node:sqlite`, dùng ĐÚNG SQL của các migration (đọc văn bản tệp, không import
// adapters/store — package dịch vụ không phụ thuộc adapter, 01 §3.1). Không bật khoá ngoại: test chỉ chèn dòng cần.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { Db, DbStatement } from '@aidev/contracts';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../../adapters/store/src/migrations/', import.meta.url));

function migrationSql(): string {
  return fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_.*\.ts$/.test(f)).sort()
    .map((f) => [...fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8').matchAll(/\/\* sql \*\/ `([\s\S]*?)`/g)].map((m) => m[1] ?? '').join('\n'))
    .join('\n');
}

export function openDb(): Db {
  const raw = new DatabaseSync(':memory:');
  raw.exec(migrationSql());
  raw.exec('PRAGMA foreign_keys = OFF');
  return {
    exec: (sql) => void raw.exec(sql),
    prepare: (sql) => raw.prepare(sql) as unknown as DbStatement,
    tx: <T>(fn: () => T): T => {
      raw.exec('BEGIN');
      try {
        const r = fn();
        raw.exec('COMMIT');
        return r;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
    close: () => raw.close(),
  };
}
