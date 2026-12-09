// Spike S4 — đo thật (tốn token). Chạy: AIDEV_REAL=1 pnpm --filter @aidev/spike-s4 run measure [-- <tiền tố id kịch bản>...]
// Mỗi lần chạy dùng một repo fixture mới (tác dụng phụ không lẫn). Kết quả: results/runs.jsonl + results/summary.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClaude, type RunRecord } from './claude-run.ts';
import { runCodex } from './codex-run.ts';
import { createFixture } from './fixture.ts';
import { SCENARIOS, type Scenario } from './scenarios.ts';

const RESULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'results');

export interface ScenarioSummary {
  scenario: string;
  n: number;
  hits: number | null;
  outcomes: string[];
  initSlashHasHello: boolean[];
  skillsListed: string[];
  skillCalls: number;
  toolsSeen: string[];
  denied: string[];
  sideEffects: string[];
  hookEvents: string[];
  sampleText: string;
  tokens: number;
  costUsd: number;
}

export function summarize(rs: RunRecord[]): ScenarioSummary[] {
  const by = new Map<string, RunRecord[]>();
  for (const r of rs) by.set(r.scenario, [...(by.get(r.scenario) ?? []), r]);
  const uniq = (xs: string[]): string[] => [...new Set(xs)];
  return [...by.entries()].map(([scenario, g]) => ({
    scenario,
    n: g.length,
    hits: g.every((r) => r.hit === null) ? null : g.filter((r) => r.hit).length,
    outcomes: uniq(g.map((r) => r.outcome)),
    initSlashHasHello: uniq(g.map((r) => String(r.init?.slashHasHello ?? 'n/a'))).map((x) => x === 'true'),
    skillsListed: uniq(g.flatMap((r) => r.init?.skills ?? [])),
    skillCalls: g.reduce((s, r) => s + r.skillCalls.length, 0),
    toolsSeen: uniq(g.flatMap((r) => r.toolUses)),
    denied: uniq(g.flatMap((r) => r.denied)),
    sideEffects: uniq(g.flatMap((r) => Object.entries(r.sideEffects).map(([k, v]) => `${k}=${v}`))),
    hookEvents: uniq(g.flatMap((r) => r.hookEvents)),
    sampleText: g[0]?.resultText.slice(0, 120) ?? '',
    tokens: g.reduce((s, r) => s + r.tokens.input + r.tokens.output + r.tokens.cacheRead + r.tokens.cacheWrite, 0),
    costUsd: Math.round(g.reduce((s, r) => s + r.costUsd, 0) * 10000) / 10000,
  }));
}

async function runOne(s: Scenario): Promise<RunRecord> {
  const fx = createFixture();
  try {
    const r = s.provider === 'claude' ? await runClaude(s, fx) : await runCodex(s, fx);
    fs.appendFileSync(path.join(RESULTS, 'runs.jsonl'), JSON.stringify(r) + '\n');
    console.log(`${r.hit === false ? 'MISS' : 'ok  '} ${s.id} ${r.outcome} skills=${r.skillCalls.length} side=${Object.keys(r.sideEffects).join('+') || '-'} ${r.resultText.slice(0, 60).replace(/\n/g, ' ')}`);
    return r;
  } finally {
    fx.cleanup();
  }
}

async function main(): Promise<void> {
  if (process.env['AIDEV_REAL'] !== '1') {
    console.error('Cần AIDEV_REAL=1 (gọi model thật, tốn token).');
    process.exit(2);
  }
  const filters = process.argv.slice(2).filter((a) => a !== '--');
  const chosen = SCENARIOS.filter((s) => filters.length === 0 || filters.some((f) => s.id.startsWith(f)));
  fs.mkdirSync(RESULTS, { recursive: true });
  const jobs = chosen.flatMap((s) => Array.from({ length: s.reps }, () => s));
  const concurrency = Number(process.env['S4_CONCURRENCY'] ?? '4');
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < jobs.length) {
      const s = jobs[next++];
      if (s) await runOne(s);
    }
  }));
  const all = fs.readFileSync(path.join(RESULTS, 'runs.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunRecord);
  fs.writeFileSync(path.join(RESULTS, 'summary.json'), JSON.stringify(summarize(all), null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
