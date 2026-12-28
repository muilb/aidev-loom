// `usage.report` giả (F12 R9: token đã dùng theo loại). Engine thật: `service-views` (T-13-09). Token tính budget theo 02 §14.2.
import type { ApiName, ApiOutput, ApiParsedInput, UsageRow } from '@aidev/contracts';

type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };
export type FakeUsage = Pick<UsageRow, 'key' | 'turns' | 'input' | 'output' | 'cacheRead' | 'cacheWrite'>;

const row = (u: FakeUsage): UsageRow => ({ ...u, budgetTokens: Math.round(u.input - 0.9 * u.cacheRead + u.output), costUsd: null, turnsWithoutCost: u.turns });

function sum(usages: readonly FakeUsage[]): FakeUsage {
  const add = (k: 'turns' | 'input' | 'output' | 'cacheRead' | 'cacheWrite') => usages.reduce((n, u) => n + u[k], 0);
  return { key: '', turns: add('turns'), input: add('input'), output: add('output'), cacheRead: add('cacheRead'), cacheWrite: add('cacheWrite') };
}

const SAMPLE: readonly FakeUsage[] = [{ key: 'claude', turns: 14, input: 1_000_000, output: 42_000, cacheRead: 800_000, cacheWrite: 120_000 }];

export function createFakeUsage(usages: readonly FakeUsage[] = SAMPLE): Pick<FakeHandlers, 'usage.report'> {
  const memory = { injectTokensEst: 0, readTokensEst: 0, consolidateTokens: 0, decisionTokens: 0, shareOfBudgetTokens: null };
  return { 'usage.report': () => ({ rows: usages.map(row), total: row(sum(usages)), jev: { byPoint: [] }, memory }) };
}
