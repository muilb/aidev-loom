// Phần ghi của index memory (F15 R9; T-15-05): `memory_units` + `memory_fts` + `memory_links` theo (project, source, version). Là cache
// trong DB trên máy, dựng lại được; không ghi file nào vào repo (AC-15-03). Một lần dựng là một transaction: version hoặc có đủ mục,
// hoặc chưa có mục nào, kể cả khi engine dừng giữa chừng.
import { type Db, type MemoryUnit, TERMINAL_STATES } from '@aidev/contracts';
import { foldText } from '@aidev/service-memory-retrieval';

/** Cổng DB của index: ghi trong transaction. */
export type MemoryIndexDb = Pick<Db, 'prepare' | 'tx'>;

/** Tăng khi đổi cách gộp chữ, cột lưu, hay cách nguồn `team` đọc một mục: version không đổi nhưng index đã lưu không dùng lại được. */
const FORMAT = 1;

const AT = 'project_id = ? AND source = ? AND version = ?';
const COLUMNS = ['tier', 'scope', 'kind', 'path', 'title', 'summary', 'status', 'tags_json', 'paths_json', 'provenance_json', 'needs_verify', 'verify_reason'] as const;
const FTS = ['title', 'summary', 'body', 'tags'] as const;

/**
 * Version mà snapshot của session còn chạy tiếp được đang giữ (02 §3.10, R54): chưa kết thúc, hoặc thất bại mà resume được. Version cũ
 * của `episodes` / `personal` không dựng lại được nên không được xoá. So theo giá trị, không theo tên khoá trong JSON.
 */
const PINNED_SQL = `SELECT DISTINCT j.atom AS version FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot,
    json_tree(CASE WHEN json_valid(w.memory_versions_json) THEN w.memory_versions_json END) j
  WHERE s.project_id = ? AND (s.state NOT IN (${TERMINAL_STATES.map((s) => `'${s}'`).join(', ')}) OR s.resumable = 1) AND j.type = 'text'`;

/** Hai hàng của một mục. Không có `version` trong giá trị so, nên mục không đổi giữ nguyên hàng và chỉ đổi cột `version`. */
function toRow(u: MemoryUnit): { unit: unknown[]; fts: string[] } {
  const p = u.provenance;
  return {
    unit: [
      u.tier, u.scope, u.kind, p.path ?? null, u.title, u.summary, u.status, JSON.stringify(u.tags), JSON.stringify(u.paths),
      JSON.stringify({ format: FORMAT, ...(p.sources ? { sources: p.sources } : {}) }), u.needsVerify ? 1 : 0, u.needsVerify?.reason ?? null,
    ],
    fts: [u.title, u.summary, u.body ?? '', u.tags.join('\n')].map(foldText),
  };
}

export interface IndexStore {
  /** Version này đã dựng xong (bằng `FORMAT` hiện tại). Kho rỗng không để lại dấu, nên luôn là false. */
  has(projectId: string, source: string, version: string): boolean;
  /** Đưa index của nguồn tới `version`. false = đã có sẵn, không ghi gì. Lỗi → không đổi gì. */
  write(projectId: string, source: string, version: string, units: readonly MemoryUnit[]): boolean;
  /** Giữ một version cho tới khi gọi hàm trả về (đúng một lần): không lần dựng nào trong engine này xoá nó. */
  hold(projectId: string, source: string, version: string): () => void;
}

/** Version đang được giữ, theo DB: bước chọn memory và query "thử truy xuất" có index riêng nhưng dùng chung bảng. */
const HOLDS = new WeakMap<MemoryIndexDb, Map<string, number>>();

export function createIndexStore(db: MemoryIndexDb): IndexStore {
  const built = db.prepare(`SELECT 1 FROM memory_units WHERE ${AT} AND json_extract(provenance_json, '$.format') = ${FORMAT} LIMIT 1`);
  const versionsOf = db.prepare(`SELECT version, max(rowid) AS last FROM memory_units WHERE project_id = ? AND source = ? GROUP BY version ORDER BY last DESC`);
  const pinned = db.prepare(PINNED_SQL);
  const rowsOf = db.prepare(`SELECT u.rowid AS rid, u.id, json_array(${COLUMNS.map((c) => `u.${c}`).join(', ')}, ${FTS.map((c) => `f.${c}`).join(', ')}) AS content
    FROM memory_units u JOIN memory_fts f ON f.rowid = u.rowid WHERE ${AT}`);
  const dropFts = db.prepare('DELETE FROM memory_fts WHERE rowid = ?');
  const dropUnit = db.prepare('DELETE FROM memory_units WHERE rowid = ?');
  const idsOf = db.prepare(`SELECT rowid AS rid FROM memory_units WHERE ${AT}`);
  const dropLinks = db.prepare(`DELETE FROM memory_links WHERE ${AT}`);
  const move = db.prepare(`UPDATE memory_units SET version = ? WHERE ${AT}`);
  const addUnit = db.prepare(`INSERT INTO memory_units (project_id, source, version, id, ${COLUMNS.join(', ')}) VALUES (${Array(4 + COLUMNS.length).fill('?').join(', ')})`);
  const addFts = db.prepare(`INSERT INTO memory_fts (rowid, ${FTS.join(', ')}) VALUES (?, ?, ?, ?, ?)`);
  const addLink = db.prepare('INSERT INTO memory_links (project_id, source, version, from_id, to_id) VALUES (?, ?, ?, ?, ?)');

  const holds = HOLDS.get(db) ?? new Map<string, number>();
  HOLDS.set(db, holds);
  const holdKey = (...parts: string[]): string => JSON.stringify(parts);
  const has: IndexStore['has'] = (...at) => built.get(...at) !== undefined;
  const drop = (rids: Iterable<number>): void => {
    for (const rid of rids) {
      dropFts.run(rid);
      dropUnit.run(rid);
    }
  };

  /** Version cũ không ai giữ, mới nhất trước. `version` sắp dựng có hàng thì đó là hàng của `FORMAT` cũ: luôn thay. */
  const unused = (projectId: string, source: string, version: string): string[] => {
    const keep = new Set(pinned.all<{ version: string }>(projectId).map((r) => r.version));
    return versionsOf.all<{ version: string }>(projectId, source).map((r) => r.version)
      .filter((v) => v === version || !(keep.has(v) || holds.has(holdKey(projectId, source, v))));
  };

  const write: IndexStore['write'] = (projectId, source, version, units) => db.tx(() => {
    if (has(projectId, source, version)) return false;
    const old = unused(projectId, source, version);
    // Dựng tiếp từ một version cũ: mục giống hệt giữ nguyên hàng (kể cả hàng FTS), chỉ ghi mục đổi. Hàng của `FORMAT` cũ luôn khác.
    const [base] = old;
    const known = new Map((base === undefined ? [] : rowsOf.all<{ rid: number; id: string; content: string }>(projectId, source, base)).map((r) => [r.id, r]));
    const changed = units.map((u) => ({ id: u.id, ...toRow(u) })).filter((r) => {
      if (known.get(r.id)?.content !== JSON.stringify([...r.unit, ...r.fts])) return true;
      known.delete(r.id);
      return false;
    });
    drop([...known.values()].map((r) => r.rid));
    for (const v of old) {
      if (v !== base) drop(idsOf.all<{ rid: number }>(projectId, source, v).map((r) => r.rid));
      dropLinks.run(projectId, source, v);
    }
    if (base !== undefined) move.run(version, projectId, source, base);
    for (const r of changed) addFts.run(addUnit.run(projectId, source, version, r.id, ...r.unit).lastInsertRowid, ...r.fts);
    for (const u of units) for (const to of new Set(u.links)) addLink.run(projectId, source, version, u.id, to);
    return true;
  });

  return {
    has,
    write,
    hold(...at) {
      const key = holdKey(...at);
      holds.set(key, (holds.get(key) ?? 0) + 1);
      return () => {
        const n = (holds.get(key) ?? 1) - 1;
        if (n > 0) holds.set(key, n);
        else holds.delete(key);
      };
    },
  };
}
