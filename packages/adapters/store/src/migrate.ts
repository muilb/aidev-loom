// Migration runner (02 §10.2): đánh số, idempotent, mỗi migration một transaction,
// DB có version lớn hơn app → từ chối mở (không chạy âm thầm).
import { STORE_SCHEMA_TOO_NEW } from '@aidev/contracts';
import type { Db } from './db.ts';

export interface Migration {
  /** Số thứ tự, bắt đầu 1, liên tiếp. */
  readonly version: number;
  readonly name: string;
  /** SQL (nhiều câu) chạy trong transaction của migration. */
  readonly sql: string;
  /** Phiên bản SQLite tối thiểu (`x.y.z`) mà SQL cần, ví dụ tokenizer FTS5 `trigram remove_diacritics` (3.45.0). */
  readonly minSqlite?: string;
}

export interface MigrateResult {
  from: number;
  to: number;
  applied: number[];
}

export class SchemaTooNewError extends Error {
  readonly code = STORE_SCHEMA_TOO_NEW;
  readonly dbVersion: number;
  readonly appVersion: number;
  constructor(dbVersion: number, appVersion: number) {
    super(
      `DB có schema version ${dbVersion}, mới hơn bản app này (hỗ trợ tối đa ${appVersion}). ` +
        'Không mở để tránh hỏng dữ liệu — hãy cập nhật aidev lên bản mới hơn.',
    );
    this.name = 'SchemaTooNewError';
    this.dbVersion = dbVersion;
    this.appVersion = appVersion;
  }
}

export class SqliteTooOldError extends Error {
  readonly code = 'store_sqlite_too_old';
  readonly sqliteVersion: string;
  readonly required: string;
  constructor(sqliteVersion: string, required: string, migration: string) {
    super(`SQLite ${sqliteVersion} quá cũ cho migration ${migration} (cần ≥ ${required}). Không nâng schema.`);
    this.name = 'SqliteTooOldError';
    this.sqliteVersion = sqliteVersion;
    this.required = required;
  }
}

/** So hai phiên bản `x.y.z` theo số: âm khi `a < b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Ném `SqliteTooOldError` nếu SQLite của `db` thấp hơn `minSqlite` của một migration sắp chạy. */
function assertSqliteFor(db: Db, pending: readonly Migration[]): void {
  const pendingWithMin = pending.filter((m) => m.minSqlite !== undefined);
  if (pendingWithMin.length === 0) return;
  const v = db.prepare('SELECT sqlite_version() AS v').get<{ v: string }>()?.v ?? '0';
  for (const m of pendingWithMin) {
    if (compareVersions(v, m.minSqlite as string) < 0) throw new SqliteTooOldError(v, m.minSqlite as string, m.name);
  }
}

export class SchemaMetaError extends Error {
  readonly code = 'store_schema_meta_invalid';
  constructor(message: string) {
    super(message);
    this.name = 'SchemaMetaError';
  }
}

/** Kiểm danh sách migration: version 1..N liên tiếp, tăng dần. Sai → lỗi lập trình. */
export function assertMigrations(migrations: readonly Migration[]): void {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(`Migration thứ ${i + 1} (${m.name}) có version ${m.version}, cần ${i + 1}`);
    }
  });
}

/** Version hiện tại của DB; 0 nếu chưa có `schema_meta`. */
export function schemaVersion(db: Db): number {
  const table = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'schema_meta'")
    .get<{ ok: number }>();
  if (!table) return 0;
  const rows = db.prepare('SELECT version FROM schema_meta').all<{ version: unknown }>();
  if (rows.length === 0) return 0;
  const v = rows[0]?.version;
  if (rows.length > 1 || typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    throw new SchemaMetaError(`schema_meta không hợp lệ (${rows.length} dòng, version=${String(v)})`);
  }
  return v;
}

/**
 * Đưa DB lên version mới nhất của `migrations`. Mỗi migration chạy trong một transaction
 * `BEGIN IMMEDIATE` cùng với cập nhật `schema_meta`; version được đọc lại trong transaction
 * nên hai process mở cùng lúc không chạy trùng.
 */
export function migrate(db: Db, migrations: readonly Migration[]): MigrateResult {
  assertMigrations(migrations);
  const latest = migrations.length;
  const from = schemaVersion(db);
  if (from > latest) throw new SchemaTooNewError(from, latest);
  // Kiểm trước khi chạy migration nào: không để DB dừng giữa chừng ở version trung gian vì SQLite cũ.
  assertSqliteFor(db, migrations.filter((m) => m.version > from));
  const applied: number[] = [];
  for (const m of migrations) {
    if (m.version <= from) continue;
    db.tx(() => {
      db.exec('CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL)');
      const now = schemaVersion(db);
      if (now > latest) throw new SchemaTooNewError(now, latest);
      if (now >= m.version) return;
      if (now !== m.version - 1) throw new SchemaMetaError(`Thiếu migration giữa ${now} và ${m.version}`);
      db.exec(m.sql);
      db.exec('DELETE FROM schema_meta');
      db.prepare('INSERT INTO schema_meta (version) VALUES (?)').run(m.version);
      applied.push(m.version);
    });
  }
  return { from, to: schemaVersion(db), applied };
}
