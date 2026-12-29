// `usage.report` giả của báo cáo usage (F13 R7, T-13-17) cho dev server và test: gộp danh sách lượt như `usageTurns` của
// `service-views` (T-13-08) — khoá nhóm, token tính budget làm tròn từng lượt, chi phí chỉ cộng lượt có số, ≤ 500 nhóm
// nhiều token trước (ngày: tăng dần), `total` gồm mọi lượt trong khoảng.
import type { ApiOutput, ApiParsedInput, UsageGroupBy, UsageReport, UsageRow } from '@aidev/contracts';
import { FAKE_PROJECT_IDS } from '../projects/fake.ts';
import { dayKey } from '../../i18n/day.ts';
import { USAGE_ROWS_MAX } from './usage-model.ts';

export interface FakeTurn {
  ts: number;
  projectId: string | null;
  workflow: { source: 'built-in' | 'user' | 'project'; id: string } | null;
  provider: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number | null;
}
export interface FakeUsageData {
  turns: readonly FakeTurn[];
  jev?: UsageReport['jev']['byPoint'];
  memory?: UsageReport['memory'];
}

const KEY: Record<UsageGroupBy, (t: FakeTurn) => string> = {
  project: (t) => t.projectId ?? '',
  workflow: ({ workflow: w, projectId }) => (w === null ? '' : w.source === 'project' ? `project:${projectId ?? ''}:${w.id}` : `${w.source}:${w.id}`),
  provider: (t) => t.provider,
  day: (t) => dayKey(new Date(t.ts)),
};

function aggregate(key: string, turns: readonly FakeTurn[]): UsageRow {
  const sum = (f: (t: FakeTurn) => number) => turns.reduce((n, t) => n + f(t), 0);
  const priced = turns.filter((t) => t.costUsd !== null);
  return {
    key,
    turns: turns.length,
    budgetTokens: sum((t) => Math.round(t.input - 0.9 * t.cacheRead + t.output)),
    input: sum((t) => t.input),
    output: sum((t) => t.output),
    cacheRead: sum((t) => t.cacheRead),
    cacheWrite: sum((t) => t.cacheWrite),
    costUsd: priced.length === 0 ? null : sum((t) => t.costUsd ?? 0),
    turnsWithoutCost: turns.length - priced.length,
  };
}

const NO_MEMORY: UsageReport['memory'] = { injectTokensEst: 0, readTokensEst: 0, consolidateTokens: 0, decisionTokens: 0, shareOfBudgetTokens: null };

export function createFakeUsageReport(data: FakeUsageData = defaultFakeUsageData()): { 'usage.report': (input: ApiParsedInput<'usage.report'>) => ApiOutput<'usage.report'> } {
  return {
    'usage.report': ({ groupBy, range }) => {
      const turns = data.turns.filter((t) => t.ts >= range.from && t.ts <= range.to);
      const groups = new Map<string, FakeTurn[]>();
      for (const t of turns) groups.set(KEY[groupBy](t), [...(groups.get(KEY[groupBy](t)) ?? []), t]);
      const byKey = (a: UsageRow, b: UsageRow) => (a.key < b.key ? -1 : 1);
      const rows = [...groups].map(([k, g]) => aggregate(k, g)).sort((a, b) => (groupBy === 'day' ? 0 : b.budgetTokens - a.budgetTokens) || byKey(a, b));
      return { rows: rows.slice(0, USAGE_ROWS_MAX), total: aggregate('', turns), jev: { byPoint: data.jev ?? [] }, memory: data.memory ?? NO_MEMORY };
    },
  };
}

const HOUR = 3_600_000;

/** Lượt mẫu trong 7 ngày gần nhất: Claude (có chi phí) và Codex (không), project đã gỡ, session không thuộc project. */
export function defaultFakeUsageData(now = Date.now()): FakeUsageData {
  const { webShop, api } = FAKE_PROJECT_IDS;
  const turn = (hoursAgo: number, projectId: string | null, workflow: FakeTurn['workflow'], input: number, costUsd: number | null): FakeTurn => ({
    ts: now - hoursAgo * HOUR, projectId, workflow, provider: costUsd === null ? 'codex' : 'claude',
    input, output: Math.round(input * 0.04), cacheRead: Math.round(input * 0.8), cacheWrite: Math.round(input * 0.1), costUsd,
  });
  return {
    turns: [
      turn(1, webShop, { source: 'built-in', id: 'implement' }, 1_250_000, 1.84),
      turn(20, webShop, { source: 'project', id: 'fix-ticket' }, 640_000, 0.92),
      turn(30, webShop, { source: 'built-in', id: 'implement' }, 410_000, null),
      turn(49, api, { source: 'user', id: 'refactor' }, 380_000, null),
      turn(75, null, { source: 'built-in', id: 'chat' }, 21_000, 0.004),
      turn(100, '01JF0000000000000000000009', { source: 'project', id: 'fix-ticket' }, 96_000, 0.11),
    ],
    jev: [
      { point: 'review.finding_resolved', calls: 48, inputTokens: 61_200, sources: { jev: 39, human: 6, default: 1, memo: 2 }, p50Ms: 640, p95Ms: 2_150 },
      { point: 'workflow.route', calls: 5, inputTokens: 4_100, sources: { jev: 0, human: 5, default: 0, memo: 0 }, p50Ms: null, p95Ms: null },
    ],
    memory: { injectTokensEst: 18_400, readTokensEst: 5_200, consolidateTokens: 0, decisionTokens: 3_900, shareOfBudgetTokens: 0.027 },
  };
}
