// Spike S5 — FTS5 + tokenizer trigram cho `memory_fts` (02 §10.1, F15 R7): có sẵn không, khớp tiếng Việt / tiếng Nhật thế nào.
import { performance } from 'node:perf_hooks';
import type { Db } from './driver.ts';

export interface FtsResult {
  fts5: boolean;
  trigram: boolean;
  /** `tokenize='trigram remove_diacritics 1'` (SQLite ≥ 3.45). */
  removeDiacritics: boolean;
  docs: number;
  insertMs: number;
  queryAvgMs: number;
  hits: Record<string, number>;
  error?: string;
}

const DOCS = 10_000;
const QUERIES: Record<string, string> = {
  vi: '"kiểm tra đăng nhập"',
  viUpper: '"KIỂM TRA ĐĂNG NHẬP"',
  ja: '"認証処理"',
  /** trigram cần ≥ 3 ký tự: truy vấn 2 ký tự không khớp qua MATCH. */
  ja2Char: '"認証"',
  en: '"retry policy"',
};

function body(i: number): { title: string; summary: string; text: string; tags: string } {
  switch (i % 3) {
    case 0:
      return {
        title: `Quy ước ${i}: kiểm tra đăng nhập trước khi gọi API`,
        summary: 'Luôn kiểm tra đăng nhập, ghi log lỗi bằng tiếng Việt có dấu.',
        text: `Mục ${i}. Hàm xác thực phải trả lỗi rõ ràng; không nuốt ngoại lệ.`,
        tags: 'auth vi',
      };
    case 1:
      return {
        title: `規約 ${i}: 認証処理の前に入力を検証する`,
        summary: '認証処理は例外を握りつぶさない。ログは日本語でも可。',
        text: `項目 ${i}。トークンの有効期限を確認すること。`,
        tags: 'auth ja',
      };
    default:
      return {
        title: `Rule ${i}: retry policy for flaky checks`,
        summary: 'Retry at most twice; record the cause.',
        text: `Entry ${i}. Do not retry on policy violations.`,
        tags: 'checks en',
      };
  }
}

function createTable(db: Db): { trigram: boolean; removeDiacritics: boolean } {
  try {
    db.exec(`CREATE VIRTUAL TABLE memory_fts USING fts5(title, summary, body, tags, tokenize="trigram remove_diacritics 1")`);
    return { trigram: true, removeDiacritics: true };
  } catch {
    db.exec(`CREATE VIRTUAL TABLE memory_fts USING fts5(title, summary, body, tags, tokenize='trigram')`);
    return { trigram: true, removeDiacritics: false };
  }
}

function hasFts5(db: Db): boolean {
  return db.prepare('PRAGMA compile_options').all().some((r) => Object.values(r)[0] === 'ENABLE_FTS5');
}

/** Tạo `memory_fts` trigram, nạp 10k mục Việt/Nhật/Anh, đo truy vấn MATCH + bm25. */
export function runFts(db: Db): FtsResult {
  const fts5 = hasFts5(db);
  const empty = { docs: 0, insertMs: 0, queryAvgMs: 0, hits: {} };
  if (!fts5) return { fts5, trigram: false, removeDiacritics: false, ...empty };
  let flags: { trigram: boolean; removeDiacritics: boolean };
  try {
    flags = createTable(db);
  } catch (e) {
    return { fts5, trigram: false, removeDiacritics: false, ...empty, error: String(e) };
  }
  const ins = db.prepare('INSERT INTO memory_fts(rowid, title, summary, body, tags) VALUES (?, ?, ?, ?, ?)');
  let t0 = performance.now();
  db.tx(() => {
    for (let i = 1; i <= DOCS; i++) {
      const d = body(i);
      ins.run(i, d.title, d.summary, d.text, d.tags);
    }
  });
  const insertMs = performance.now() - t0;

  const q = db.prepare('SELECT rowid, bm25(memory_fts) AS score FROM memory_fts WHERE memory_fts MATCH ? ORDER BY score LIMIT 500');
  const count = db.prepare('SELECT count(*) AS c FROM memory_fts WHERE memory_fts MATCH ?');
  // remove_diacritics bỏ dấu thanh/mũ nhưng KHÔNG gộp "đ" → "d": "dang nhap" không khớp "đăng nhập".
  const noDiacritics = { viNoDiacritics: '"kiem tra"', viNoDiacriticsD: '"dang nhap"' };
  const queries = { ...QUERIES, ...(flags.removeDiacritics ? noDiacritics : {}) };
  const hits: Record<string, number> = {};
  for (const [k, v] of Object.entries(queries)) hits[k] = Number(count.get(v)?.['c'] ?? 0);
  // Truy vấn < 3 ký tự: MATCH trả 0; LIKE vẫn đúng nhưng quét toàn bảng (không dùng index trigram).
  hits['ja2CharLike'] = Number(db.prepare("SELECT count(*) AS c FROM memory_fts WHERE title LIKE '%認証%'").get()?.['c'] ?? 0);

  const rounds = 50;
  t0 = performance.now();
  for (let i = 0; i < rounds; i++) for (const v of Object.values(QUERIES)) q.all(v);
  const queryAvgMs = (performance.now() - t0) / (rounds * Object.keys(QUERIES).length);
  return {
    fts5,
    ...flags,
    docs: DOCS,
    insertMs: Math.round(insertMs * 1000) / 1000,
    queryAvgMs: Math.round(queryAvgMs * 1000) / 1000,
    hits,
  };
}
