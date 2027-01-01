/** @aidev/adapter-store — Store SQLite của engine (better-sqlite3, WAL, foreign_keys) + migration (ADR-005, 02 §10). */
import { openDb, type Db } from './db.ts';
import { migrate, type Migration } from './migrate.ts';
import { MIGRATIONS } from './migrations/index.ts';

export const PACKAGE_NAME = '@aidev/adapter-store';

export { BUSY_TIMEOUT_MS, MEMORY_DB, StoreOpenError, openDb } from './db.ts';
export type { Db, DbStatement } from './db.ts';
export { ENGINE_LOCK_WAIT_MS, EngineLockedError, acquireEngineLock } from './lock.ts';
export type { EngineLock } from './lock.ts';
export {
  SchemaMetaError, SchemaTooNewError, SqliteTooOldError, assertMigrations, compareVersions, migrate, schemaVersion,
} from './migrate.ts';
export type { MigrateResult, Migration } from './migrate.ts';
export { copyBeforeUpgrade } from './upgrade-copy.ts';
export type { UpgradeCopyOptions } from './upgrade-copy.ts';
export { MIGRATIONS } from './migrations/index.ts';

/** Version schema mà bản app này hiểu. */
export const LATEST_SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Mở DB và đưa schema lên bản mới nhất. DB mới hơn app → `SchemaTooNewError` (DB được đóng lại).
 */
export function openStore(file: string, migrations: readonly Migration[] = MIGRATIONS): Db {
  const db = openDb(file);
  try {
    migrate(db, migrations);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
