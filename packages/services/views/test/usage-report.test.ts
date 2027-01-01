// T-13-08 / T-13-09: `usage.report` (F13 R7) — phần `agent_turns` nhóm theo project / workflow / provider / ngày trong
// khoảng thời gian, token tính budget (02 §14.2), token thô 4 loại, `costUsd` chỉ cộng lượt có số; phần Jev từ `decisions`;
// cột Memory (F15 R47–R48).
import {
  DECISION_SOURCES, EMPTY_MEMORY_USAGE, MemoryUsageTotalsSchema, UsageReportInputSchema, UsageReportSchema, UsageRowSchema, budgetTokens, type UsageReport, type UsageRow,
} from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { registerTreeViewHandlers } from '../src/tree.ts';
import { memoryTotals, USAGE_ROWS_MAX, usageTurns } from '../src/usage-report.ts';

const P1 = '01JF00000000000000000000P1';
const P2 = '01JF00000000000000000000P2';
const S1 = '01JF00000000000000000000S1';
const S2 = '01JF00000000000000000000S2';
const S3 = '01JF00000000000000000000S3';
const CHAT = '01JF00000000000000000000S4';
const S5 = '01JF00000000000000000000S5';
const S6 = '01JF00000000000000000000S6';
const DAY = 24 * 60 * 60 * 1000;

// Ngày theo giờ địa phương: ép múi +07 (không có giờ mùa hè) để test bắt được nhóm theo UTC. Windows không nhận tên
// IANA trong TZ nên giữ múi của máy; kỳ vọng vẫn tính bằng `Date` địa phương.
const prevTz = process.env.TZ;
beforeAll(() => {
  if (process.platform !== 'win32') process.env.TZ = 'Asia/Ho_Chi_Minh';
});
afterAll(() => {
  if (prevTz === undefined) delete process.env.TZ;
  else process.env.TZ = prevTz;
});

let h: Harness | undefined;
afterEach(() => {
  h?.db.close();
  h = undefined;
});

interface Turn {
  session: string;
  provider: string;
  at: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  cost: number | null;
}

function seed(): Harness {
  const x = harness();
  h = x;
  registerTreeViewHandlers(x.router);
  // Tiêu đề khác id để phân biệt khoá nhóm dùng id; `snap-proj` là workflow của project trùng id với workflow có sẵn.
  const snap = (hash: string, source: string, id: string, title: string) =>
    x.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 1)')
      .run(hash, JSON.stringify({ isolationLevel: 'A', source, workflow: { schema: 'aidev/workflow@1', id, title, steps: [] } }));
  snap('snap-feature', 'built-in', 'feature', 'Tính năng');
  snap('snap-chat', 'built-in', 'chat', 'Trò chuyện');
  snap('snap-proj', 'project', 'feature', 'Tính năng riêng');
  for (const [id, path] of [[P1, '/p1'], [P2, '/p2']]) x.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 1)').run(id, id, path);
  const sessions = [
    [S1, 1, P1, 'snap-feature'], [S2, 2, P2, 'snap-feature'], [S3, 3, P1, 'snap-chat'], [CHAT, 4, null, 'snap-chat'],
    [S5, 5, P1, 'snap-proj'], [S6, 6, P2, 'snap-proj'],
  ] as const;
  for (const [id, seq, project, snapHash] of sessions) {
    x.db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, ?, ?, 't', '{}', 'running', 1, 1)`).run(id, seq, project, snapHash);
    x.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'code', 1, 1, 'done')").run(`run-${id}`, id);
  }
  return x;
}

let turnSeq = 0;
function addTurns(x: Harness, turns: readonly Turn[]): void {
  const ins = x.db.prepare(`INSERT INTO agent_turns (id, step_run_id, provider, input_tokens, output_tokens, cache_read, cache_write,
    cost_usd_estimate, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const t of turns) {
    turnSeq += 1;
    ins.run(`turn-${turnSeq}`, `run-${t.session}`, t.provider, t.input, t.output, t.cacheRead, t.cacheWrite, t.cost, t.at, t.at + 1000);
  }
}

/** Tổng mong đợi tính bằng JS trên chính các lượt đã ghi, `budgetTokens` của lõi cho từng lượt. */
function expected(key: string, turns: readonly Turn[]): UsageRow {
  const n = (v: number | null) => v ?? 0;
  const costs = turns.filter((t) => t.cost !== null).map((t) => t.cost ?? 0);
  return {
    key,
    turns: turns.length,
    budgetTokens: turns.reduce((a, t) => a + budgetTokens({ input: n(t.input), output: n(t.output), cacheRead: n(t.cacheRead), cacheWrite: n(t.cacheWrite) }), 0),
    input: turns.reduce((a, t) => a + n(t.input), 0),
    output: turns.reduce((a, t) => a + n(t.output), 0),
    cacheRead: turns.reduce((a, t) => a + n(t.cacheRead), 0),
    cacheWrite: turns.reduce((a, t) => a + n(t.cacheWrite), 0),
    costUsd: costs.length === 0 ? null : costs.reduce((a, c) => a + c, 0),
    turnsWithoutCost: turns.length - costs.length,
  };
}

function report(x: Harness, groupBy: string, from: number, to: number): { rows: UsageRow[]; total: UsageRow } {
  const out = usageTurns(x.services, UsageReportInputSchema.parse({ groupBy, range: { from, to } }));
  for (const r of [...out.rows, out.total]) UsageRowSchema.parse(r);
  return out;
}

const close = (row: UsageRow, want: UsageRow) => {
  expect({ ...row, costUsd: null }).toEqual({ ...want, costUsd: null });
  if (want.costUsd === null) expect(row.costUsd).toBeNull();
  else expect(row.costUsd).toBeCloseTo(want.costUsd, 9);
};

const T0 = new Date(2026, 11, 1, 12).getTime();
/** Lượt giả: cache đọc tận cùng 5 → `0,9 × cacheRead` lẻ ,5, kiểm cách làm tròn từng lượt. */
const turn = (session: string, provider: string, at: number, i: number, cost: number | null): Turn => ({
  session, provider, at, input: 1000 + 37 * i, output: 200 + 11 * i, cacheRead: 15 + 10 * i, cacheWrite: 3 * i, cost,
});

describe('usage.report phần agent_turns (F13 R7, T-13-08)', () => {
  it('AC-13-05 (engine): nhóm theo project khớp tổng `agent_turns`, mỗi lượt làm tròn như lõi; session không project → khoá rỗng', () => {
    const x = seed();
    const turns = [
      turn(S1, 'claude', T0, 1, 0.01), turn(S1, 'claude', T0 + 1, 2, 0.02), turn(S3, 'codex', T0 + 2, 3, null),
      turn(S2, 'claude', T0 + 3, 4, 0.04), turn(CHAT, 'claude', T0 + 4, 5, 0.05),
      { session: S2, provider: 'codex', at: T0 + 5, input: null, output: null, cacheRead: null, cacheWrite: null, cost: null },
    ];
    addTurns(x, turns);
    const out = report(x, 'project', T0, T0 + DAY);
    const p1 = expected(P1, turns.filter((t) => t.session === S1 || t.session === S3));
    const p2 = expected(P2, turns.filter((t) => t.session === S2));
    const none = expected('', turns.filter((t) => t.session === CHAT));
    // Thứ tự: token tính budget giảm dần.
    const want = [p1, p2, none].sort((a, b) => b.budgetTokens - a.budgetTokens);
    expect(out.rows.map((r) => r.key)).toEqual(want.map((r) => r.key));
    want.forEach((w, i) => close(out.rows[i] as UsageRow, w));
    close(out.total, expected('', turns));
    // Tổng của cột bằng tổng các dòng (không nhóm nào bị cắt).
    expect(out.rows.reduce((a, r) => a + r.budgetTokens, 0)).toBe(out.total.budgetTokens);
    expect(out.rows.reduce((a, r) => a + r.turns, 0)).toBe(out.total.turns);
  });

  it('AC-13-14 (engine): lượt Codex không có chi phí → `costUsd` của Codex null, tổng chỉ cộng Claude và đếm `turnsWithoutCost`', () => {
    const x = seed();
    const turns = [turn(S1, 'claude', T0, 1, 0.25), turn(S1, 'codex', T0 + 1, 2, null), turn(S2, 'codex', T0 + 2, 3, null), turn(S2, 'claude', T0 + 3, 4, 0.5)];
    addTurns(x, turns);
    const out = report(x, 'provider', T0, T0 + DAY);
    const byKey = new Map(out.rows.map((r) => [r.key, r]));
    expect(byKey.get('codex')).toMatchObject({ turns: 2, costUsd: null, turnsWithoutCost: 2 });
    expect(byKey.get('claude')).toMatchObject({ turns: 2, turnsWithoutCost: 0 });
    expect(byKey.get('claude')?.costUsd).toBeCloseTo(0.75, 9);
    expect(out.total.costUsd).toBeCloseTo(0.75, 9);
    expect(out.total.turnsWithoutCost).toBe(2);
    close(out.total, expected('', turns));
  });

  it('nhóm theo workflow (id trong snapshot) và theo ngày địa phương; khoảng tính cả hai đầu, lượt ngoài khoảng bị bỏ', () => {
    const x = seed();
    const lateDec1 = new Date(2026, 11, 1, 23, 30).getTime();
    const earlyDec2 = new Date(2026, 11, 2, 0, 30).getTime();
    const dec5 = new Date(2026, 11, 5, 9).getTime();
    const turns = [
      turn(S1, 'claude', T0, 1, 0.1), turn(S3, 'claude', lateDec1, 2, 0.1), turn(S2, 'codex', earlyDec2, 3, null),
      turn(CHAT, 'claude', dec5, 4, 0.1),
    ];
    const before = turn(S1, 'claude', T0 - 1, 9, 1);
    const after = turn(S1, 'claude', dec5 + 1, 9, 1);
    addTurns(x, [...turns, before, after]);
    const byWf = report(x, 'workflow', T0, dec5);
    expect(byWf.rows.map((r) => r.key).sort()).toEqual(['built-in:chat', 'built-in:feature']);
    close(byWf.rows.find((r) => r.key === 'built-in:feature') as UsageRow, expected('built-in:feature', [turns[0], turns[2]] as Turn[]));
    close(byWf.rows.find((r) => r.key === 'built-in:chat') as UsageRow, expected('built-in:chat', [turns[1], turns[3]] as Turn[]));
    close(byWf.total, expected('', turns));

    const byDay = report(x, 'day', T0, dec5);
    expect(byDay.rows.map((r) => [r.key, r.turns])).toEqual([['2026-12-01', 2], ['2026-12-02', 1], ['2026-12-05', 1]]);
    close(byDay.rows[1] as UsageRow, expected('2026-12-02', [turns[2]] as Turn[]));
  });

  it('khoảng không có lượt → không dòng, tổng 0, `costUsd` null', () => {
    const x = seed();
    addTurns(x, [turn(S1, 'claude', T0, 1, 0.1)]);
    const out = report(x, 'project', T0 + 1, T0 + DAY);
    expect(out.rows).toEqual([]);
    expect(out.total).toEqual({ key: '', turns: 0, budgetTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: null, turnsWithoutCost: 0 });
  });

  it('INV-11: quá 500 nhóm → trả 500 nhóm nhiều token nhất, tổng vẫn gồm mọi lượt', () => {
    const x = seed();
    const turns = Array.from({ length: USAGE_ROWS_MAX + 1 }, (_, i) => turn(S1, `p${String(i).padStart(3, '0')}`, T0 + i, i, null));
    addTurns(x, turns);
    const out = report(x, 'provider', T0, T0 + DAY);
    expect(out.rows).toHaveLength(USAGE_ROWS_MAX);
    expect(out.rows[0]?.key).toBe('p500');
    expect(out.rows.some((r) => r.key === 'p000')).toBe(false);
    close(out.total, expected('', turns));
    expect(out.total.turnsWithoutCost).toBe(USAGE_ROWS_MAX + 1);
  });

  it('nhóm theo workflow: workflow của project trùng id ở hai project là hai nhóm, khác workflow có sẵn cùng id (review #262)', () => {
    const x = seed();
    const turns = [turn(S1, 'claude', T0, 1, null), turn(S5, 'claude', T0 + 1, 2, null), turn(S6, 'claude', T0 + 2, 3, null)];
    addTurns(x, turns);
    const out = report(x, 'workflow', T0, T0 + DAY);
    expect(out.rows.map((r) => r.key).sort()).toEqual(['built-in:feature', `project:${P1}:feature`, `project:${P2}:feature`]);
    expect(out.rows.every((r) => r.turns === 1)).toBe(true);
  });
});

/** Một bản ghi `decisions` giả; chỉ các cột báo cáo đọc. */
interface Dec {
  point: string;
  source: string;
  at: number;
  input?: number | null;
  output?: number | null;
  latency?: number | null;
  session?: string;
}
let decSeq = 0;
function addDecisions(x: Harness, decs: readonly Dec[]): void {
  const ins = x.db.prepare(`INSERT INTO decisions (id, session_id, step_run_id, point, question_hash, question_json, source, input_tokens, output_tokens,
    latency_ms, created_at) VALUES (?, ?, ?, ?, 'qh', '{}', ?, ?, ?, ?, ?)`);
  for (const d of decs) {
    decSeq += 1;
    ins.run(`dec-${decSeq}`, d.session ?? S1, `run-${d.session ?? S1}`, d.point, d.source, d.input ?? null, d.output ?? null, d.latency ?? null, d.at);
  }
}

let muSeq = 0;
function addMemoryUsage(x: Harness, rows: readonly { kind: string; mode: string | null; tokens: number | null; at: number; reason?: string; session?: string }[]): void {
  const ins = x.db.prepare(`INSERT INTO memory_usage (id, step_run_id, scope, unit_id, kind, mode, reason, tokens_est, created_at)
    VALUES (?, ?, 'team', 'u1', ?, ?, ?, ?, ?)`);
  for (const r of rows) {
    muSeq += 1;
    ins.run(`mu-${muSeq}`, `run-${r.session ?? S1}`, r.kind, r.mode, r.reason ?? null, r.tokens, r.at);
  }
}

async function fullReport(x: Harness, groupBy: string, from: number, to: number): Promise<UsageReport> {
  return UsageReportSchema.parse(await x.call('usage.report', { groupBy, range: { from, to } }));
}

/** Phân vị hạng gần nhất ⌈p·n⌉ (1-based) trên dãy đã sắp. */
const nearestRank = (xs: readonly number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.ceil((p / 100) * s.length) - 1] ?? null;
};

describe('usage.report phần Jev + cột Memory (F13 R7, F15 R47–R48, T-13-09)', () => {
  it('AC-13-08 (báo cáo Jev): theo điểm khớp tổng bảng `decisions` — số lần gọi, token vào, số lần theo nguồn, p50 / p95', async () => {
    const x = seed();
    const lat = [120, 80, 300, 210, 95, 400, 150, 1000, 60, 250, 90];
    const resolved: Dec[] = lat.map((l, i) => ({ point: 'review.finding_resolved', source: i < 9 ? 'jev' : 'human', at: T0 + i, input: 40 + i, output: 5, latency: l }));
    const others: Dec[] = [
      { point: 'review.finding_resolved', source: 'default', at: T0 + 20 },
      { point: 'review.finding_resolved', source: 'memo', at: T0 + 21, input: null },
      { point: 'step:route-fix', source: 'jev', at: T0 + 22, input: 500, latency: 1500 },
      { point: 'memory.relevant', source: 'default', at: T0 + 23 },
    ];
    addDecisions(x, [...resolved, ...others, { point: 'review.finding_resolved', source: 'jev', at: T0 - 1, input: 9999, latency: 1 }]);
    const out = await fullReport(x, 'project', T0, T0 + DAY);
    const all = [...resolved, ...others];
    // Nhiều lần gọi trước, rồi theo tên điểm.
    expect(out.jev.byPoint.map((p) => [p.point, p.calls])).toEqual([['review.finding_resolved', 13], ['memory.relevant', 1], ['step:route-fix', 1]]);
    const fr = out.jev.byPoint[0];
    expect(fr?.sources).toEqual({ jev: 9, human: 2, default: 1, memo: 1 });
    expect(fr?.inputTokens).toBe(resolved.reduce((a, d) => a + (d.input ?? 0), 0));
    expect(fr?.p50Ms).toBe(nearestRank(lat, 50));
    expect(fr?.p95Ms).toBe(nearestRank(lat, 95));
    expect(fr?.p50Ms).toBe(150);
    expect(fr?.p95Ms).toBe(1000);
    expect(out.jev.byPoint.find((p) => p.point === 'step:route-fix')).toMatchObject({ inputTokens: 500, p50Ms: 1500, p95Ms: 1500 });
    expect(out.jev.byPoint.find((p) => p.point === 'memory.relevant')).toMatchObject({ calls: 1, inputTokens: 0, p50Ms: null, p95Ms: null });
    // Tổng của phần Jev bằng tổng bảng `decisions` trong khoảng.
    const sum = (f: (p: UsageReport['jev']['byPoint'][number]) => number) => out.jev.byPoint.reduce((a, p) => a + f(p), 0);
    expect(sum((p) => p.calls)).toBe(all.length);
    expect(sum((p) => p.inputTokens)).toBe(all.reduce((a, d) => a + (d.input ?? 0), 0));
    for (const src of DECISION_SOURCES) expect(sum((p) => p.sources[src])).toBe(all.filter((d) => d.source === src).length);
  });

  it('AC-15-30 (engine: cột Memory): chèn + đọc là ước lượng, bỏ shadow; Jev `memory.*` chính xác; % trên token tính budget', async () => {
    const x = seed();
    const turns = [turn(S1, 'claude', T0, 1, 0.1), turn(S2, 'codex', T0 + 1, 2, null)];
    addTurns(x, turns);
    addMemoryUsage(x, [
      { kind: 'injected', mode: 'active', tokens: 600, at: T0 },
      { kind: 'injected', mode: 'active', tokens: 400, at: T0 + DAY },
      { kind: 'injected', mode: 'shadow', tokens: 900, at: T0 },
      { kind: 'read', mode: null, tokens: 150, at: T0 + 5 },
      { kind: 'read', mode: 'active', tokens: null, at: T0 + 6 },
      { kind: 'injected', mode: 'active', tokens: 7000, at: T0 + DAY + 1 },
    ]);
    addDecisions(x, [
      { point: 'memory.relevant', source: 'jev', at: T0, input: 100, output: 20, latency: 50 },
      { point: 'memory.same', source: 'jev', at: T0 + 1, input: 30, output: 5, latency: 70 },
      { point: 'review.same_finding', source: 'jev', at: T0 + 2, input: 999, output: 99, latency: 70 },
      { point: 'memory.relevant', source: 'jev', at: T0 - 1, input: 5000, output: 1, latency: 1 },
    ]);
    const out = await fullReport(x, 'provider', T0, T0 + DAY);
    const budget = expected('', turns).budgetTokens;
    expect(out.total.budgetTokens).toBe(budget);
    expect(out.memory).toEqual({
      injectTokensEst: 1000,
      readTokensEst: 150,
      consolidateTokens: 0,
      decisionTokens: 155,
      shareOfBudgetTokens: 1150 / budget,
    });
  });

  it('AC-15-30 (engine: tổng khớp), F15 R47: `usage.memory` theo step run, session, project cộng lại đúng bảng; Jev khớp `decisions`, consolidator 0 vì `agent_turns` không có lượt nào của nó; phần ước lượng mang tên `*Est`', () => {
    const x = seed();
    addTurns(x, [turn(S1, 'claude', T0, 1, 0.1), turn(S3, 'codex', T0 + 1, 2, null)]);
    addMemoryUsage(x, [
      { kind: 'injected', mode: 'active', tokens: 600, at: T0 },
      { kind: 'injected', mode: 'shadow', tokens: 900, at: T0 },
      { kind: 'injected', mode: 'active', reason: 'budget', tokens: 800, at: T0 },
      { kind: 'read', mode: null, tokens: 150, at: T0 + 5 },
      { kind: 'injected', mode: 'active', tokens: 70, at: T0, session: S3 },
      { kind: 'read', mode: null, tokens: 5, at: T0 + DAY, session: S3 },
      { kind: 'read', mode: null, tokens: 40, at: T0, session: S2 },
    ]);
    addDecisions(x, [
      { point: 'memory.relevant', source: 'jev', at: T0, input: 100, output: 20, latency: 50 },
      { point: 'memory.relevant', source: 'memo', at: T0 + 1, input: null },
      { point: 'review.same_finding', source: 'jev', at: T0 + 2, input: 999, output: 99, latency: 70 },
      { point: 'memory.same', source: 'jev', at: T0 + 3, input: 30, output: 5, latency: 70, session: S3 },
      { point: 'memory.same', source: 'jev', at: T0 + 3, input: 1, output: 1, latency: 70, session: S2 },
    ]);
    const s1 = { injectTokensEst: 600, readTokensEst: 150, consolidateTokens: 0, decisionCalls: 2, decisionTokens: 120 };
    const s3 = { injectTokensEst: 70, readTokensEst: 5, consolidateTokens: 0, decisionCalls: 1, decisionTokens: 35 };
    expect(MemoryUsageTotalsSchema.parse(memoryTotals(x.services, { sessionId: S1 }))).toEqual(s1);
    expect(memoryTotals(x.services, { stepRunId: `run-${S1}` })).toEqual(s1);
    expect(memoryTotals(x.services, { sessionId: S3 })).toEqual(s3);
    const p1 = { injectTokensEst: 670, readTokensEst: 155, consolidateTokens: 0, decisionCalls: 3, decisionTokens: 155 };
    expect(memoryTotals(x.services, { projectId: P1 })).toEqual(p1);
    expect(memoryTotals(x.services, { projectId: P1, from: T0 + 1, to: T0 + 5 })).toEqual({ ...EMPTY_MEMORY_USAGE, readTokensEst: 150, decisionCalls: 2, decisionTokens: 35 });
    expect(memoryTotals(x.services, { sessionId: S5 })).toEqual(EMPTY_MEMORY_USAGE);
    // Đối chiếu với hai bảng gốc (AC-15-30): mọi bản ghi điểm `memory.*`, và lượt agent của consolidator (chưa có ở Phase 2).
    const all = memoryTotals(x.services, {});
    const d = x.db.prepare("SELECT COUNT(*) AS n, SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)) AS t FROM decisions WHERE point LIKE 'memory.%'").get<{ n: number; t: number }>();
    const turns = x.db.prepare("SELECT COUNT(*) AS n FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.step_id <> 'code'").get<{ n: number }>();
    expect([all.decisionCalls, all.decisionTokens, turns?.n, all.consolidateTokens]).toEqual([d?.n, d?.t, 0, 0]);
    expect(all.consolidateTokens + all.decisionTokens).toBe(157);
    // Lượt "Nhờ AI gom nhóm" (R38) không thuộc session: chỉ có ở số của project và toàn máy, trong khoảng thời gian.
    const run = x.db.prepare("INSERT INTO memory_group_runs VALUES (?, ?, 'claude', 'm', ?, ?, ?, 0, ?, ?)");
    run.run('g1', P1, 1000, 100, 500, null, T0);
    run.run('g2', P1, 10, 1, 0, 'quota', T0 + DAY);
    expect(memoryTotals(x.services, { projectId: P1 })).toEqual({ ...p1, consolidateTokens: 650 + 11 });
    expect(memoryTotals(x.services, { projectId: P1, to: T0 + 1 }).consolidateTokens).toBe(650);
    expect(memoryTotals(x.services, {}).consolidateTokens).toBe(661);
    for (const at of [{ sessionId: S1 }, { stepRunId: `run-${S1}` }]) expect(memoryTotals(x.services, at).consolidateTokens).toBe(0);
  });

  it('khoảng tính cả mốc `to` cho `decisions` và `memory_usage`; ngay sau `to` bị bỏ (review #263)', async () => {
    const x = seed();
    addDecisions(x, [
      { point: 'memory.relevant', source: 'jev', at: T0 + DAY, input: 7, output: 3, latency: 40 },
      { point: 'memory.relevant', source: 'human', at: T0 + DAY + 1, input: 900, output: 90, latency: 9 },
    ]);
    addMemoryUsage(x, [
      { kind: 'read', mode: null, tokens: 11, at: T0 + DAY },
      { kind: 'read', mode: null, tokens: 500, at: T0 + DAY + 1 },
    ]);
    const out = await fullReport(x, 'project', T0, T0 + DAY);
    expect(out.jev.byPoint).toEqual([
      { point: 'memory.relevant', calls: 1, inputTokens: 7, sources: { jev: 1, human: 0, default: 0, memo: 0 }, p50Ms: 40, p95Ms: 40 },
    ]);
    expect(out.memory).toMatchObject({ readTokensEst: 11, decisionTokens: 10 });
  });

  it('khoảng trống → không dòng, phần Jev rỗng, Memory 0 và tỉ lệ `null`; memory vượt token budget → tỉ lệ chặn ở 1', async () => {
    const x = seed();
    const empty = await fullReport(x, 'day', T0, T0 + DAY);
    expect(empty.rows).toEqual([]);
    expect(empty.jev.byPoint).toEqual([]);
    expect(empty.memory).toEqual({ injectTokensEst: 0, readTokensEst: 0, consolidateTokens: 0, decisionTokens: 0, shareOfBudgetTokens: null });
    addTurns(x, [{ session: S1, provider: 'claude', at: T0, input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: null }]);
    // Lượt gom nhóm nằm ngoài token của agent: có ở số token, không kéo tỉ lệ lên.
    x.db.prepare("INSERT INTO memory_group_runs VALUES ('g', ?, 'claude', 'm', 300, 30, 0, 0, NULL, ?)").run(P1, T0);
    addMemoryUsage(x, [{ kind: 'injected', mode: 'active', tokens: 11, at: T0 }]);
    expect((await fullReport(x, 'day', T0, T0 + DAY)).memory).toMatchObject({ consolidateTokens: 330, shareOfBudgetTokens: 0.1 });
    addMemoryUsage(x, [{ kind: 'injected', mode: 'active', tokens: 5000, at: T0 }]);
    expect((await fullReport(x, 'day', T0, T0 + DAY)).memory.shareOfBudgetTokens).toBe(1);
  });
});
