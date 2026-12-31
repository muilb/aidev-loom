// Gộp kết quả các reviewer của một lần chạy bước `review` và so ngưỡng (F07 R2, R4, R5; T-07-07). Chỉ đọc DB: phần ghi vẫn là
// `findingsWrite` trong transaction kết quả bước, và dùng cùng cách nhận ra finding cũ (`existing`), nên hai nơi luôn khớp nhau.
import { type Db, type Finding, FINDING_SEVERITIES, type FindingSeverity, IdSchema, type ReviewMerge, type ReviewReport, type ReviewThreshold } from '@aidev/contracts';
import { normalizeFile } from '@aidev/kernel';
import { type FindingRow, rankOf, readFindings, severityRank } from './feedback.ts';
import { fingerprint } from './fingerprint.ts';
import { existing } from './lifecycle.ts';

/** R4: reviewer kết luận trượt mà không nêu finding nào. */
export const FAIL_WITHOUT_REASON = 'reviewer fail không nêu lý do';
/** R5: cùng file, dòng cách nhau tới ngần này mà khác fingerprint thì chưa chắc là hai lỗi. */
const NEAR_LINES = 10;

interface Reported {
  finding: Finding;
  /** Finding đã lưu, hoặc fingerprint nếu là finding mới: hai mục cùng khoá là một finding. */
  key: string;
  /** Đã có trong DB trước lần chạy này. */
  known: boolean;
  dismissed: boolean;
}

function toReported(db: Db, sessionId: string, report: ReviewReport): Reported[] {
  const said = report.verdict === 'fail' && report.findings.length === 0
    ? [{ ref: null, file: null, line: null, severity: 'major' as const, message: FAIL_WITHOUT_REASON }]
    : report.findings;
  return said.map(({ ref, ...rest }) => {
    const base = { ...rest, source: 'review' as const, reporter: report.reporter };
    const fp = fingerprint(base.source, base.file, base.message);
    // `ref` do AI viết: sai dạng, không có trong session, đã bỏ qua hay đã gộp thì coi như không có (AC-07-20).
    const id = IdSchema.safeParse(ref).data;
    const row = existing(db, sessionId, id ? { ...base, id } : base, fp);
    const dismissed = row?.state === 'dismissed';
    return { finding: id !== undefined && row?.id === id && !dismissed ? { ...base, id } : base, key: row?.id ?? fp, known: row !== undefined, dismissed };
  });
}

/**
 * Khoá được giữ của từng finding khi `same` nói các cặp này là một. Trùng bắc cầu thì chung một nhóm; giữ finding đã lưu lâu nhất (id là ULID),
 * không có thì giữ finding báo trước.
 */
function keepers(reported: readonly Reported[], same: ReviewMerge['unsure']): (key: string) => string {
  const root = new Map<string, string>();
  const find = (key: string): string => { const up = root.get(key); return up === undefined ? key : find(up); };
  const order = new Map<string, number>();
  const ids = [...new Set(reported.filter((r) => r.known).map((r) => r.key))].sort();
  for (const key of [...ids, ...reported.map((r) => r.key)]) if (!order.has(key)) order.set(key, order.size);
  for (const [i, j] of same) {
    const [a, b] = [reported[i], reported[j]];
    if (!a || !b || a.dismissed || b.dismissed) continue;
    const [keep, drop] = [find(a.key), find(b.key)].sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0));
    if (keep !== undefined && drop !== undefined && keep !== drop) root.set(drop, keep);
  }
  return find;
}

/** Mỗi finding tính một lần, theo mức nặng nhất được báo; finding người dùng đã bỏ qua không tính (AC-07-13). */
function withinThreshold(reported: readonly Reported[], t: ReviewThreshold): boolean {
  const worst = new Map<string, FindingSeverity>();
  for (const { key, dismissed, finding } of reported) {
    const before = worst.get(key);
    if (!dismissed && (before === undefined || rankOf(finding.severity) < rankOf(before))) worst.set(key, finding.severity);
  }
  const count = (s: FindingSeverity): number => [...worst.values()].filter((v) => v === s).length;
  return FINDING_SEVERITIES.every((s) => count(s) <= (t[`max_${s}`] ?? Infinity));
}

/** Mỗi cặp finding một lần, dù nhiều reviewer cùng báo. */
function unsurePairs(reported: readonly Reported[]): [number, number][] {
  const seen = new Set<string>();
  const out: [number, number][] = [];
  reported.forEach((a, i) => {
    for (let j = i + 1; j < reported.length; j++) {
      const b = reported[j];
      if (!b || a.key === b.key || a.dismissed || b.dismissed || a.finding.file === null || normalizeFile(a.finding.file) !== normalizeFile(b.finding.file)) continue;
      if (a.finding.line === null || b.finding.line === null || Math.abs(a.finding.line - b.finding.line) > NEAR_LINES) continue;
      const pair = [a.key, b.key].sort().join('|');
      if (seen.has(pair)) continue;
      seen.add(pair);
      out.push([i, j]);
    }
  });
  return out;
}

/** `ctx.review.merge`. */
export function mergeReviews(db: Db, sessionId: string, reports: readonly ReviewReport[], threshold: ReviewThreshold, same: ReviewMerge['unsure'] = []): ReviewMerge {
  const said = reports.flatMap((r) => toReported(db, sessionId, r));
  const keeper = keepers(said, same);
  const reported = said.map((r): Reported => {
    const key = keeper(r.key);
    return key === r.key ? r : { ...r, key, finding: { ...r.finding, sameAs: key } };
  });
  return { findings: reported.map((r) => r.finding), verdict: withinThreshold(reported, threshold) ? 'pass' : 'fail', unsure: unsurePairs(reported) };
}

/** SQLite trả 0 / 1. */
type OpenRow = Omit<FindingRow, 'fallback'> & { fallback: number };

/** `ctx.review.open`: finding còn mở mà bước này đã báo ở các lần trước, nặng trước (R1); finding dự phòng của `fail_when` có cờ `fallback` (F06 R20). */
export function openReviewFindings(db: Db, sessionId: string, stepId: string): Finding[] {
  const rows = db.prepare(
    `SELECT f.id AS id, f.file AS file, f.line AS line, f.severity AS severity, f.message AS message, f.source AS source, f.state AS state,
            EXISTS (SELECT 1 FROM finding_occurrences o WHERE o.finding_id = f.id AND json_extract(o.raw_json, '$.fallback') = 1) AS fallback
       FROM findings f
      WHERE f.session_id = ? AND f.state IN ('open', 'reopened')
        AND EXISTS (SELECT 1 FROM finding_occurrences o JOIN step_runs r ON r.id = o.step_run_id WHERE o.finding_id = f.id AND r.step_id = ?)
      ORDER BY ${severityRank('f.severity')}, f.id`,
  ).all<OpenRow>(sessionId, stepId);
  return readFindings(rows.map(({ fallback, ...r }): FindingRow => (fallback ? { ...r, fallback: true } : r)));
}
