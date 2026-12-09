// S10 (2)(3)(4): chạy dataset có nhãn qua JevDecisionProvider thật (profile typesafe, model ghim).
// Chạy: node spikes/s10-jev/src/eval.ts <point> [base|reversed|swapped] [--limit N]
// Kết quả từng ví dụ: spikes/s10-jev/results/eval-<point>-<variant>.jsonl (không chứa khoá).
import fs from 'node:fs';
import path from 'node:path';
import { isDecisionError } from '@aidev/contracts';
import type { Answer } from '@aidev/contracts';
import { createJevProvider, TYPESAFE } from '@aidev/decision-jev';
import { loadDataset } from './dataset.ts';
import { POINTS, questionFor, stateFor } from './points.ts';
import type { Example, PointId, Variant } from './points.ts';
import { callsUsed, countedFetch, OUT } from './raw.ts';

const CONCURRENCY = 4;

export interface EvalRow {
  id: string;
  lang: string;
  expected: boolean | string;
  variant: Variant;
  model?: string;
  answer?: Answer;
  order?: string[];
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  error?: string;
}

async function runOne(point: PointId, ex: Example, variant: Variant): Promise<EvalRow> {
  const provider = createJevProvider({ fetch: countedFetch(`eval:${point}:${variant}`) });
  const question = questionFor(point, ex, variant);
  const row: EvalRow = { id: ex.id, lang: ex.lang, expected: ex.expected, variant };
  if (question.type === 'choice') row.order = Object.keys(question.criteria);
  try {
    const res = await provider.ask({ model: TYPESAFE.pinnedModel, state: stateFor(point, ex, variant), questions: { q: question } }, new AbortController().signal);
    Object.assign(row, { model: res.model, answer: res.answers['q'], latencyMs: res.latencyMs, inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens });
  } catch (e) {
    row.error = isDecisionError(e) ? `${e.code}: ${e.message}` : String(e);
  }
  return row;
}

async function main(): Promise<void> {
  const [point, variantArg] = process.argv.slice(2) as [PointId | undefined, Variant | undefined];
  if (!point || !POINTS.includes(point)) throw new Error(`Dùng: eval.ts <${POINTS.join('|')}> [base|reversed|swapped] [--limit N]`);
  const variant = variantArg ?? 'base';
  const li = process.argv.indexOf('--limit');
  let data = loadDataset(point);
  if (li > 0) data = data.slice(0, Number(process.argv[li + 1]));
  const outFile = path.join(OUT, `eval-${point}-${variant}.jsonl`);
  const done = new Set(fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as EvalRow).id) : []);
  const todo = data.filter((d) => !done.has(d.id));
  console.log(`${point}/${variant}: ${todo.length} ví dụ cần chạy (đã có ${done.size}); đã dùng ${callsUsed()} lần gọi`);
  for (let i = 0; i < todo.length; i += CONCURRENCY) {
    const rows = await Promise.all(todo.slice(i, i + CONCURRENCY).map((ex) => runOne(point, ex, variant)));
    for (const r of rows) {
      fs.appendFileSync(outFile, JSON.stringify(r) + '\n');
      if (r.error) console.log(`  ${r.id}: LỖI ${r.error}`);
      if (r.error?.startsWith('auth')) throw new Error('Lỗi xác thực — dừng sớm');
    }
  }
  console.log(`xong; tổng lần gọi đã dùng ${callsUsed()}`);
}

await main();
