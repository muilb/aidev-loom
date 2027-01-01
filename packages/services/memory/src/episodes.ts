// Nguồn memory `episodes` (F15 R3, R8; T-15-04): tóm tắt tất định, không LLM, cho session đã kết thúc của một project. Chỉ đọc
// DB trên máy; không ghi gì, không gửi đi đâu. File đã đổi lấy từ output bước agent (`filesChanged`), không cần worktree còn.
import { createHash } from 'node:crypto';
import { type Db, GitPrOutputSchema, type MemorySource, type MemoryUnit, TERMINAL_STATES } from '@aidev/contracts';
import { PR_RUN_DONE, branchOf } from '@aidev/kernel';
import { clip, EPISODE_TAGS, safeLine, usablePath, within } from '@aidev/service-memory-retrieval';
import { NO_STORE_VERSION } from './team-source.ts';

/** Cổng DB của `service-memory`: engine-host truyền DB của engine; nguồn memory chỉ có câu `SELECT`. */
export type MemoryDb = Pick<Db, 'prepare'>;

/** Trần (spec chỉ nêu 500 ký tự của yêu cầu). `episodes`: số session mới nhất được đưa vào. `*Chars` là ký tự, `*Bytes` là byte UTF-8. */
export const EPISODE_LIMITS = {
  episodes: 1000, titleChars: 200, requestChars: 500, summaryChars: 400, lineChars: 200, pathChars: 300,
  findings: 10, checks: 20, files: 20, paths: 100, pathsBytes: 8 * 1024, bodyBytes: 8 * 1024,
} as const;

/** Tăng khi đổi cách tóm tắt hay bộ che secret: index đã lưu (R9) theo version cũ không được dùng lại. */
const FORMAT = 2;
/** Số session dựng giữa hai lần nhường event loop. */
const BATCH = 20;
const L = EPISODE_LIMITS;

const SEEN = "f.session_id = ? AND f.state <> 'merged_into'";
const RUN_JSON = 'json_each(CASE WHEN json_valid(r.output_json) THEN r.output_json END';
/**
 * Mốc của từng session: mọi thứ trong tóm tắt còn đổi được sau khi session kết thúc, đọc rẻ (không đụng cột chữ dài). Chạy
 * tiếp rồi kết thúc lại đổi `ended_at`; sau khi kết thúc chỉ còn đổi tên, bỏ qua / mở lại finding, và bước đóng muộn sau khi
 * huỷ (`closeCancelledRuns` của lõi; hiện không kèm output, tính vào để không phải dựa vào điều đó).
 */
const STAMP_SQL = `SELECT id, json_array(title, state, state_reason, ended_at,
    CASE state WHEN 'cancelled' THEN (SELECT group_concat(x) FROM (SELECT r.state || coalesce(r.ended_at, '') AS x FROM step_runs r WHERE r.session_id = sessions.id ORDER BY r.rowid)) END,
    (SELECT group_concat(x) FROM (SELECT f.rowid || f.state AS x FROM findings f WHERE f.session_id = sessions.id ORDER BY f.state, f.rowid))) AS stamp
  FROM sessions WHERE project_id = ? AND json_extract(workspace_pin_json, '$.fromPr') IS NULL AND state IN (${TERMINAL_STATES.map((s) => `'${s}'`).join(', ')})`;
/** Id các bước dùng step type này (JSON), từ snapshot của session. */
const stepsOf = (uses: string): string => `(SELECT json_group_array(json_extract(st.value, '$.id')) FROM json_each(w.workflow_json, '$.workflow.steps') st WHERE json_extract(st.value, '$.uses') = '${uses}')`;
const SESSION_SQL = `SELECT s.seq, s.title, s.request, s.state, s.state_reason AS reason, json_extract(w.workflow_json, '$.workflow.title') AS workflow,
    CASE WHEN json_valid(s.workspace_json) THEN json_extract(s.workspace_json, '$.branch') END AS branch, ${stepsOf('check')} AS checkSteps, ${stepsOf('git.pr')} AS prSteps
  FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?`;
const PR_SQL = `SELECT output_json AS out FROM step_runs WHERE session_id = ? AND ${PR_RUN_DONE} AND step_id IN (SELECT value FROM json_each(?))
  ORDER BY rowid DESC LIMIT 1`;
/** Chưa xử lý trước, rồi theo mức. */
const FINDINGS_SQL = `SELECT f.file, f.line, f.severity, f.message, f.state, count(*) OVER () AS total FROM findings f WHERE ${SEEN}
  ORDER BY f.state IN ('resolved', 'dismissed'), CASE f.severity WHEN 'critical' THEN 0 WHEN 'major' THEN 1 WHEN 'minor' THEN 2 ELSE 3 END, f.id
  LIMIT ${L.findings}`;
/** Lần chạy cuối của mỗi bước `check`; check trượt trước. */
const CHECKS_SQL = `SELECT CASE c.type WHEN 'object' THEN json_extract(c.value, '$.name') END AS name,
    CASE c.type WHEN 'object' THEN json_extract(c.value, '$.status') END AS status, count(*) OVER () AS total
  FROM (SELECT max(x.rowid) AS last FROM step_runs x WHERE x.session_id = ? AND x.state <> 'skipped' AND x.step_id IN (SELECT value FROM json_each(?)) GROUP BY x.step_id)
    JOIN step_runs r ON r.rowid = last, ${RUN_JSON}, '$.results') c
  ORDER BY CASE status WHEN 'failed' THEN 0 WHEN 'passed' THEN 2 ELSE 1 END, r.rowid, c.key LIMIT ${L.checks}`;
/** Hợp `filesChanged` của mọi lượt agent; file có finding đứng trước để không bị trần cắt mất. */
const FILES_SQL = `SELECT path, count(*) OVER () AS total
  FROM (SELECT DISTINCT j.value AS path FROM step_runs r, ${RUN_JSON}, '$.filesChanged') j WHERE r.session_id = ? AND j.type = 'text' AND typeof(j.key) = 'integer')
  ORDER BY path IN (SELECT f.file FROM findings f WHERE ${SEEN} AND f.file IS NOT NULL) DESC, path LIMIT ${L.paths}`;

interface SessionRow { seq: number; title: string; request: string | null; state: string; reason: string | null; branch: unknown; workflow: string | null; checkSteps: string; prSteps: string }
interface FindingRow { file: string | null; line: number | null; severity: string; message: string; state: string; total: number }
interface CheckRow { name: string | null; status: string | null; total: number }
interface Stamp { id: string; stamp: string }
interface Built { stamp: string; unit: MemoryUnit }

const RESULTS: Readonly<Record<string, string>> = { succeeded: 'thành công', failed: 'thất bại', cancelled: 'đã huỷ' };
const CHECKS: Readonly<Record<string, string>> = { passed: 'đạt', failed: 'trượt', env_error: 'lỗi môi trường', cancelled: 'đã huỷ' };
/** `marked_resolved` là lời của agent, chưa ai kiểm lại (02 §10.3). */
const handled = (state: string): string => (state === 'resolved' ? 'đã xử lý' : state === 'dismissed' ? 'đã xử lý: dev bỏ qua' : 'chưa xử lý');

/** PR của session (output `git.pr` cuối cùng): địa chỉ bỏ phần đăng nhập, tham số; `number` khi là PR đã tạo. */
function prOf(json: string | undefined): { text: string; number?: number } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json ?? 'null');
  } catch {
    return null;
  }
  const out = GitPrOutputSchema.safeParse(raw).data;
  if (!out) return null;
  if (out.url === undefined) return { text: out.kind === 'local' ? 'không có remote, chưa đẩy' : 'chưa tạo, branch đã đẩy' };
  const { origin, pathname } = new URL(out.url);
  const url = safeLine(origin + pathname, L.lineChars);
  if (out.kind === 'compare') return { text: `chưa tạo, link so sánh ${url}` };
  const number = Number(/\/(?:pull|merge_requests)\/(\d{1,9})\/?$/.exec(pathname)?.[1] ?? 0);
  return { text: url, ...(number > 0 ? { number } : {}) };
}

function section(title: string, lines: readonly string[], total: number): string[] {
  if (total === 0) return [];
  const more = total > lines.length ? [`- … và ${total - lines.length} mục khác`] : [];
  return [`${title} (${total}):`, ...lines.map((l) => `- ${l}`), ...more];
}

/** Đọc và tóm tắt một session. Mọi chữ qua `safeLine` / `usablePath`: che secret, bỏ ký tự ẩn, rồi mới cắt. */
function episodeReader(db: MemoryDb): (id: string) => MemoryUnit {
  const session = db.prepare(SESSION_SQL);
  const findingsOf = db.prepare(FINDINGS_SQL);
  const prRun = db.prepare(PR_SQL);
  const checksOf = db.prepare(CHECKS_SQL);
  const filesOf = db.prepare(FILES_SQL);
  return (id) => {
    const s = session.get<SessionRow>(id);
    if (!s) throw new Error(`memory: không đọc lại được session ${id}`);
    const findings = findingsOf.all<FindingRow>(id);
    const checks = checksOf.all<CheckRow>(id, s.checkSteps);
    const files = filesOf.all<{ path: string; total: number }>(id, id);
    const paths = within(files.map((f) => f.path).filter((p) => usablePath(p, L.pathChars)), L.pathsBytes);
    const [name, pr, first] = [branchOf(s.branch), prOf(prRun.get<{ out: string }>(id, s.prSteps)?.out), findings[0]];
    const place = (f: FindingRow) => (f.file !== null && usablePath(f.file, L.pathChars) ? `${f.file}${f.line === null ? '' : `:${f.line}`}: ` : '');
    const totalFiles = files[0]?.total ?? 0;
    const lines = [
      `Kết quả: ${RESULTS[s.state] ?? s.state}${s.reason ? ` (${s.reason})` : ''}`,
      ...(s.workflow ? [`Workflow: ${safeLine(s.workflow, L.lineChars)}`] : []),
      ...(s.request ? [`Yêu cầu: ${safeLine(s.request, L.requestChars)}`] : []),
      ...(pr ? [`PR: ${pr.text}`] : []),
      ...section('Finding', findings.map((f) => `[${f.severity}] ${place(f)}${safeLine(f.message, L.lineChars)} (${handled(f.state)})`), findings[0]?.total ?? 0),
      ...section('Check', checks.map((c) => `${safeLine(c.name ?? '?', L.lineChars)}: ${CHECKS[c.status ?? ''] ?? 'không rõ'}`), checks[0]?.total ?? 0),
      ...section('File đã đổi', paths.slice(0, L.files), totalFiles),
    ];
    const body = within(lines, L.bodyBytes - 32);
    const summary = [
      `${name ? safeLine(name, L.lineChars) : `session #${s.seq}`} `,
      totalFiles === 0 ? 'không đổi file' : paths[0] === undefined ? `sửa ${totalFiles} file` : `sửa ${paths[0]}${totalFiles > 1 ? ` và ${totalFiles - 1} file khác` : ''}`,
      first ? `: finding "${safeLine(first.message, 100)}" (${handled(first.state)})${first.total > 1 ? ` và ${first.total - 1} finding khác` : ''}` : '',
    ].join('');
    return {
      id: `episode:${id}`, tier: 'episodic', scope: 'local', kind: 'episode', title: safeLine(s.title, L.titleChars) || `Session #${s.seq}`, summary: clip(summary, L.summaryChars),
      body: (body.length < lines.length ? [...body, '… (cắt bớt)'] : body).join('\n'), paths, links: [], status: 'active',
      tags: [...(first ? [EPISODE_TAGS.finding] : []), ...(checks.some((c) => c.status === 'failed') ? [EPISODE_TAGS.checkFailed] : [])],
      provenance: { source: 'episodes', version: NO_STORE_VERSION, sources: [{ session: id, ...(pr?.number ? { pr: pr.number } : {}) }] },
    };
  };
}

/**
 * `<id session lớn nhất>.<băm mốc>`: riêng id lớn nhất không đủ (R3), vì session cũ có thể kết thúc sau session mới và nội
 * dung một episode còn đổi sau khi kết thúc.
 */
const versionOf = (rows: readonly Stamp[]): string =>
  (rows[0] ? `${rows[0].id}.${createHash('sha256').update(JSON.stringify([FORMAT, rows])).digest('hex').slice(0, 32)}` : NO_STORE_VERSION);

/**
 * Nguồn `episodes`; unit mới nhất đứng trước. Session bắt đầu từ một PR không có ở đây: nhận xét của nó là về PR đó (F10 R20).
 * Bỏ qua `root` / `configSha`: dữ liệu theo project trong DB.
 */
export function createEpisodeSource({ db }: { db: MemoryDb }): MemorySource {
  const all = db.prepare(`${STAMP_SQL} ORDER BY id DESC LIMIT ${L.episodes}`);
  const one = db.prepare(`${STAMP_SQL} AND id = ?`);
  const read = episodeReader(db);
  // Unit của lần tải gần nhất: thêm một session thì lần tải sau chỉ dựng session đó. Mốc quyết định nội dung nên dùng lại được.
  let kept = new Map<string, Built>();
  return {
    id: 'episodes',
    tier: 'episodic',
    version: ({ projectId }) => Promise.resolve(versionOf(all.all<Stamp>(projectId))),
    async load({ projectId }) {
      const done = new Map(kept);
      // Dữ liệu có thể đổi ở mỗi lần nhường event loop: so lại mốc rồi chỉ dựng phần lệch. Vòng cuối không nhường, nên mọi unit
      // đúng với version ghi trên chúng.
      for (;;) {
        const rows = all.all<Stamp>(projectId);
        const stale = rows.filter((r) => done.get(r.id)?.stamp !== r.stamp);
        for (const [i, { id }] of stale.entries()) {
          if (stale.length > BATCH && i % BATCH === 0) await new Promise<void>((r) => setImmediate(r));
          const now = one.get<Stamp>(projectId, id);
          if (now) done.set(id, { stamp: now.stamp, unit: read(id) });
        }
        if (stale.length > BATCH) continue;
        const version = versionOf(rows);
        kept = new Map(rows.flatMap(({ id }) => {
          const built = done.get(id);
          return built ? [[id, built] as const] : [];
        }));
        return [...kept.values()].map(({ unit }) => ({ ...unit, provenance: { ...unit.provenance, version } }));
      }
    },
  };
}
