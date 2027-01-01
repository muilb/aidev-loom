// T-13-07: hiệu năng `audit.export` (AC-13-03; plan F13 §8 "Đo bộ nhớ") — 100 000 event + transcript giả trong DB file tạm,
// đỉnh bộ nhớ < 50 MB, không tính rác chưa dọn (cả khi đĩa chậm: bắt được bỏ chờ `drain`), file xuất đủ dòng, đúng thứ tự `id`, transcript đã
// che secret (khoá giả), huỷ giữa chừng không để lại file. Đo thêm `auditEventQuery` theo bộ lọc (review #259) và
// `usage.report` phần Jev / Memory (review #263): kế hoạch truy vấn + thời gian, in ra log.
// Số event: `AIDEV_T1307_EVENTS` (mặc định 100 000 = mức AC).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { type AuditFilter, type AuditJobEvent, AuditJobEventSchema, REDACTED } from '@aidev/contracts';
import { auditEventQuery, registerAuditViewHandlers, registerUsageReportHandlers } from '@aidev/service-views';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerAuditHandlers } from '../src/index.ts';
import { MB, memorySampler, perfEnv, type PerfEnv, seedSealedEvents, tmpDir, tsOf } from './helpers/perf.ts';

const COUNT = Number(process.env.AIDEV_T1307_EVENTS ?? '100000');
/** Ngưỡng thời gian chỉ ép ở nightly (`AIDEV_PERF=1`, file chạy riêng); trong `gates` runner tranh CPU nên chỉ in ra log. */
const STRICT_TIME = process.env.AIDEV_PERF === '1';
const PAD = 400;
const LIMIT = 50 * MB;
const TIMEOUT = Math.max(120_000, COUNT);
const SECRET = 'khoá-giả-của-provider-T1307-9f8e7d';
const RUN = '01JF00000000000000000000AA';
const SESSIONS = Array.from({ length: 20 }, (_, k) => `01JFPERF${String(k).padStart(18, '0')}`);
const P1 = '01JFPERF0000000000000000P1';
const P2 = '01JFPERF0000000000000000P2';
const TURNS = 3;
const LINES_PER_TURN = 200;

/** Event thứ `i`: 1/5 là event hệ thống, còn lại chia đều 20 session; 1 ‰ `policy_override`, 1 % `settings_changed`. */
const sessionOf = (i: number) => (i % 5 === 0 ? null : (SESSIONS[Math.floor(i / 5) % SESSIONS.length] ?? null));
const typeOf = (i: number) => (i % 1000 === 0 ? 'policy_override' : i % 100 === 0 ? 'settings_changed' : 'project_updated');
const actorOf = (i: number) => (['agent:claude', 'user', 'system'] as const)[i % 3] ?? 'user';

let env: PerfEnv;
let home: string;
let out: string;

function writeTranscripts(): void {
  for (const sid of SESSIONS) {
    const dir = path.join(home, 'sessions', sid, 'transcript');
    fs.mkdirSync(dir, { recursive: true });
    for (let turn = 1; turn <= TURNS; turn++) {
      const text = Array.from({ length: LINES_PER_TURN }, (_, j) =>
        `${JSON.stringify({ ts: j, item: { kind: 'tool', input: { apiKey: 'abc', note: `dùng ${SECRET} lần ${j}` } } })}\n`).join('');
      const file = path.join(dir, `${RUN}-${turn}.jsonl`);
      if (turn === 2) fs.writeFileSync(`${file}.gz`, zlib.gzipSync(text));
      else fs.writeFileSync(file, text);
    }
  }
}

beforeAll(() => {
  env = perfEnv('export-perf');
  home = tmpDir('export-home');
  out = tmpDir('export-out');
  const t = performance.now();
  env.raw.exec("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)");
  env.raw.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P1, 'p1', path.join(home, 'p1'));
  env.raw.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P2, 'p2', path.join(home, 'p2'));
  const ins = env.raw.prepare("INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, ?, 'h1', 't', '{}', 'done', 0, 0)");
  SESSIONS.forEach((sid, k) => ins.run(sid, k + 1, k % 2 === 0 ? P1 : P2));
  seedSealedEvents(env.raw, { count: COUNT, pad: PAD, sessionOf, typeOf, actorOf });
  writeTranscripts();
  console.log(`[T-13-07] dựng ${COUNT} event + ${SESSIONS.length * TURNS} tệp transcript: ${Math.round(performance.now() - t)} ms`);
  registerAuditHandlers(env.router, { home, secretEnvKeys: () => ['PERF_PROVIDER_KEY'], env: { PERF_PROVIDER_KEY: SECRET } });
  registerAuditViewHandlers(env.router);
  registerUsageReportHandlers(env.router);
}, TIMEOUT);
afterAll(() => {
  env.close();
  for (const d of [home, out]) fs.rmSync(d, { recursive: true, force: true });
});

function jobEvents(jobId: string): AuditJobEvent[] {
  return env.published.flatMap((p) => p.events).map((x) => AuditJobEventSchema.parse(x)).filter((x) => x.jobId === jobId);
}

async function finished(jobId: string): Promise<AuditJobEvent> {
  for (;;) {
    const last = jobEvents(jobId).at(-1);
    if (last && last.state !== 'running') return last;
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Chạy một lần xuất, đo đỉnh bộ nhớ từ trước khi gọi tới khi job xong. */
async function measuredExport(file: string, includeTranscripts: boolean, label: string) {
  const mem = memorySampler(LIMIT);
  env.onPublish = mem.sample;
  const t = performance.now();
  const { jobId } = await env.call('audit.export', { path: file, includeTranscripts });
  const last = await finished(jobId);
  const ms = Math.round(performance.now() - t);
  const peak = mem.stop();
  env.onPublish = null;
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  console.log(`[T-13-07] xuất ${COUNT} event (${label}): ${ms} ms, ${(size / MB).toFixed(1)} MB, đỉnh heapUsed+external+arrayBuffers ${(peak.heap / MB).toFixed(1)} MB, rss ${(peak.rss / MB).toFixed(1)} MB, ${peak.samples} mẫu, ${peak.rechecks} lần đo lại sau GC`);
  return { last, peak };
}

const auditExportedCount = () => env.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'audit_exported'").get()?.['n'];

/**
 * Đĩa chậm (ổ mạng, USB): mỗi lần ghi của stream file xuất xong sau thời gian tỉ lệ số byte (`mbPerSec`), chậm hơn tốc độ
 * job đọc DB và dựng dòng. Ghi lại phần chờ ghi lớn nhất (`writableLength` sau mỗi `write`): có chờ `drain` thì ≤ một
 * lô; bỏ chờ thì bản xuất dồn trong bộ nhớ.
 */
function slowDisk(mbPerSec: number) {
  const real = fs.createWriteStream;
  const delay = (bytes: number) => bytes / (mbPerSec * MB) * 1000;
  const stats = { maxBuffered: 0 };
  const spy = vi.spyOn(fs, 'createWriteStream').mockImplementation(((p: fs.PathLike, o?: Parameters<typeof fs.createWriteStream>[1]) => {
    const s = real(p, o);
    const write = s._write.bind(s);
    s._write = (chunk: Buffer, enc, cb) => write(chunk, enc, (err) => setTimeout(() => cb(err), delay(chunk.length)));
    const writev = s._writev?.bind(s);
    if (writev) {
      s._writev = (chunks, cb) =>
        writev(chunks, (err) => setTimeout(() => cb(err), delay(chunks.reduce((n, c) => n + (c.chunk as Buffer).length, 0))));
    }
    const userWrite = s.write.bind(s) as (chunk: unknown) => boolean;
    s.write = ((chunk: unknown) => {
      const ok = userWrite(chunk);
      stats.maxBuffered = Math.max(stats.maxBuffered, s.writableLength);
      return ok;
    }) as typeof s.write;
    return s;
  }) as typeof fs.createWriteStream);
  return { spy, stats };
}

describe(`service-audit — hiệu năng audit.export, ${COUNT} event (T-13-07)`, () => {
  it('AC-13-03, INV-12: kèm transcript — đỉnh bộ nhớ < 50 MB; đủ dòng, đúng thứ tự id, transcript đã che secret, không còn .part', async () => {
    const file = path.join(out, 'audit.jsonl');
    const before = auditExportedCount() as number;
    const { last, peak } = await measuredExport(file, true, 'kèm transcript');
    expect(peak.heap).toBeLessThan(LIMIT);
    expect(peak.rss).toBeLessThan(LIMIT);
    expect(last).toMatchObject({ state: 'done', progress: { done: COUNT, total: COUNT }, result: { path: file, count: COUNT, auditRecorded: true } });
    expect(fs.existsSync(`${file}.part`)).toBe(false);
    expect(auditExportedCount()).toBe(before + 1);

    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain(SECRET);
    const rows = text.trimEnd().split('\n').map((l) => JSON.parse(l) as { kind: string; id?: number; sessionId?: string; item?: unknown });
    const ids = rows.filter((r) => r.kind === 'event').map((r) => r.id);
    expect(ids).toHaveLength(COUNT);
    expect(ids.every((id, i) => id === i + 1)).toBe(true);
    const tr = rows.filter((r) => r.kind === 'transcript');
    expect(rows.findIndex((r) => r.kind === 'transcript')).toBe(COUNT); // transcript sau mọi event
    expect(tr).toHaveLength(SESSIONS.length * TURNS * LINES_PER_TURN);
    expect(tr[0]?.item).toEqual({ kind: 'tool', input: { apiKey: REDACTED, note: `dùng ${REDACTED} lần 0` } });
  }, TIMEOUT);

  it('AC-13-03: đĩa chậm — chờ drain giữ phần chờ ghi ≤ một lô và đỉnh bộ nhớ < 50 MB', async () => {
    const { spy, stats } = slowDisk(32);
    try {
      const file = path.join(out, 'slow.jsonl');
      const total = COUNT + (auditExportedCount() as number); // `audit_exported` của lần xuất trước cũng vào bản xuất
      const { last, peak } = await measuredExport(file, false, 'đĩa chậm 32 MB/s');
      expect(peak.heap).toBeLessThan(LIMIT);
      expect(peak.rss).toBeLessThan(LIMIT);
      expect(last).toMatchObject({ state: 'done', result: { count: total } });
      expect(spy).toHaveBeenCalledTimes(1);
      console.log(`[T-13-07] đĩa chậm: phần chờ ghi lớn nhất ${(stats.maxBuffered / MB).toFixed(2)} MB`);
      expect(stats.maxBuffered).toBeLessThan(2 * MB); // một lô 500 dòng ≈ 0,4 MB
    } finally {
      spy.mockRestore();
    }
  }, TIMEOUT);

  it('AC-13-03: huỷ giữa chừng → cancelled, không để lại file xuất lẫn .part, không ghi audit_exported', async () => {
    const file = path.join(out, 'cancel.jsonl');
    const before = auditExportedCount();
    const { jobId } = await env.call('audit.export', { path: file, includeTranscripts: true });
    while ((jobEvents(jobId).at(-1)?.progress.done ?? 0) === 0) await new Promise((r) => setTimeout(r, 5));
    expect(await env.call('audit.cancel', { jobId })).toEqual({ cancelled: true });
    for (let i = 0; i < 400 && fs.existsSync(`${file}.part`); i++) await new Promise((r) => setTimeout(r, 5));
    expect(jobEvents(jobId).at(-1)).toMatchObject({ state: 'cancelled' });
    const p = jobEvents(jobId).at(-1)?.progress;
    expect(p?.done).toBeLessThan(p?.total ?? 0);
    expect(fs.existsSync(file) || fs.existsSync(`${file}.part`)).toBe(false);
    expect(auditExportedCount()).toBe(before);
  }, TIMEOUT);
});

/** Thời gian (ms, 1 chữ số thập phân) của `fn`. */
function timed(fn: () => unknown): number {
  const t = performance.now();
  fn();
  return Math.round((performance.now() - t) * 10) / 10;
}

const plan = (sql: string, params: readonly (string | number)[]) =>
  (env.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map((r) => r.detail).join(' | ');

describe(`đo thêm truy vấn trên ${COUNT} event (T-13-07, review #259 / #263)`, () => {
  it('F13 R5: auditEventQuery theo từng bộ lọc — trang đầu audit.list < 500 ms (NFR-01), in kế hoạch + thời gian COUNT của xuất', async () => {
    const mid = tsOf(Math.floor(COUNT / 2));
    const cases: [string, AuditFilter][] = [
      ['một loại', { types: ['policy_override'] }],
      ['nhiều loại + khoảng thời gian', { types: ['policy_override', 'settings_changed'], from: mid, to: mid + 3_600_000 }],
      ['actor user', { actor: 'user' }],
      ['actor agent', { actor: 'agent' }],
      ['projectId', { projectId: P1 }],
      ['sessionId', { sessionId: SESSIONS[1] ?? '' }],
    ];
    const report: string[] = [];
    for (const [name, filter] of cases) {
      const q = auditEventQuery(filter);
      const listSql = `SELECT e.*, s.seq, s.title, s.project_id ${q.sql} ORDER BY e.id DESC LIMIT 51`; // cột như audit.list
      const countSql = `SELECT COUNT(*) AS n ${q.sql} AND e.id <= ?`;
      const t0 = performance.now();
      const page = (await env.call('audit.list', { filter, limit: 50 })).items.length;
      const listMs = Math.round((performance.now() - t0) * 10) / 10;
      const countMs = timed(() => env.raw.prepare(countSql).get(...q.params, COUNT));
      report.push(`  ${name}: audit.list ${listMs} ms (${page} dòng) [${plan(listSql, q.params)}]; COUNT xuất ${countMs} ms [${plan(countSql, [...q.params, COUNT])}]`);
      expect(page).toBeGreaterThan(0);
      if (STRICT_TIME) expect(listMs).toBeLessThan(500);
    }
    console.log(`[T-13-07] auditEventQuery trên ${COUNT} event:\n${report.join('\n')}`);
  }, TIMEOUT);

  it('F13 R7: usage.report phần Jev (decisions) và Memory (memory_usage) lọc theo created_at — in kế hoạch + thời gian', async () => {
    const n = COUNT;
    const DAY = 86_400_000;
    const t0 = tsOf(0);
    const points = ['workflow.route', 'review.same_finding', 'approval.scope_drift', 'memory.inject'];
    const sources = ['jev', 'human', 'default', 'memo'];
    env.raw.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('run', ?, 's', 1, 1, 'done')").run(SESSIONS[0] ?? '');
    env.raw.exec('BEGIN');
    const dec = env.raw.prepare(`INSERT INTO decisions (id, session_id, point, question_hash, question_json, source, input_tokens, output_tokens,
      latency_ms, created_at) VALUES (?, ?, ?, 'qh', '{}', ?, 100, 10, ?, ?)`);
    const mu = env.raw.prepare(`INSERT INTO memory_usage (id, step_run_id, scope, unit_id, kind, mode, tokens_est, created_at)
      VALUES (?, 'run', 'team', ?, ?, NULL, 50, ?)`);
    for (let i = 0; i < n; i++) {
      const at = t0 + Math.floor((i / n) * 30 * DAY); // rải đều 30 ngày
      dec.run(`d${i}`, SESSIONS[i % SESSIONS.length] ?? null, points[i % points.length] ?? '', sources[i % sources.length] ?? '', i % 500, at);
      mu.run(`m${i}`, `u${i % 100}`, i % 2 === 0 ? 'injected' : 'read', at);
    }
    env.raw.exec('COMMIT');
    const report: string[] = [];
    for (const [name, from, to] of [['1 ngày', t0 + 10 * DAY, t0 + 11 * DAY], ['30 ngày', t0, t0 + 30 * DAY]] as const) {
      const t = performance.now();
      const r = await env.call('usage.report', { groupBy: 'project', range: { from, to } });
      const ms = Math.round((performance.now() - t) * 10) / 10;
      const decPlan = plan('SELECT point FROM decisions WHERE created_at >= ? AND created_at <= ?', [from, to]);
      const muPlan = plan("SELECT TOTAL(tokens_est) FROM memory_usage WHERE kind = 'injected' AND created_at >= ? AND created_at <= ?", [from, to]);
      report.push(`  ${name}: usage.report ${ms} ms (Jev ${r.jev.byPoint.length} điểm); decisions [${decPlan}]; memory_usage [${muPlan}]`);
      expect(r.jev.byPoint.reduce((s, p) => s + p.calls, 0)).toBeGreaterThan(0);
      if (STRICT_TIME) expect(ms).toBeLessThan(2000);
    }
    console.log(`[T-13-07] usage.report trên ${n} decisions + ${n} memory_usage:\n${report.join('\n')}`);
  }, TIMEOUT);
});
