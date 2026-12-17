// T-13-08: phần `agent_turns` của `usage.report` (F13 R7) — nhóm theo project / workflow / provider / ngày trong khoảng
// thời gian, một truy vấn tổng hợp; token tính budget (02 §14.2), token thô 4 loại, `costUsd` chỉ cộng lượt có số.
import { UsageReportInputSchema, UsageRowSchema, budgetTokens, type UsageRow } from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { USAGE_ROWS_MAX, usageTurns } from '../src/usage-report.ts';

const P1 = '01JF00000000000000000000P1';
const P2 = '01JF00000000000000000000P2';
const S1 = '01JF00000000000000000000S1';
const S2 = '01JF00000000000000000000S2';
const S3 = '01JF00000000000000000000S3';
const CHAT = '01JF00000000000000000000S4';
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
  const snap = (hash: string, id: string) =>
    x.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 1)')
      .run(hash, JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: { schema: 'aidev/workflow@1', id, title: id, steps: [] } }));
  snap('snap-feature', 'feature');
  snap('snap-chat', 'chat');
  for (const [id, path] of [[P1, '/p1'], [P2, '/p2']]) x.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 1)').run(id, id, path);
  for (const [id, seq, project, snapHash] of [[S1, 1, P1, 'snap-feature'], [S2, 2, P2, 'snap-feature'], [S3, 3, P1, 'snap-chat'], [CHAT, 4, null, 'snap-chat']] as const) {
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
    expect(byWf.rows.map((r) => r.key).sort()).toEqual(['chat', 'feature']);
    close(byWf.rows.find((r) => r.key === 'feature') as UsageRow, expected('feature', [turns[0], turns[2]] as Turn[]));
    close(byWf.rows.find((r) => r.key === 'chat') as UsageRow, expected('chat', [turns[1], turns[3]] as Turn[]));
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
});
