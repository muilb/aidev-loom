// Spike S3 — đo thật (tốn token). Chạy: AIDEV_REAL=1 pnpm --filter @aidev/spike-s3 run measure -- <kế hoạch>
// Kế hoạch: danh sách `provider:model:variant:tools:n` cách nhau dấu phẩy, ví dụ
//   claude:haiku:v1:readonly:20,codex:gpt-6-luna:v2:readonly:20
// Kết quả nối vào results/runs.jsonl (đã che đường dẫn); results/summary.json tính lại từ toàn bộ runs.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClaude } from './claude-run.ts';
import { runCodex } from './codex-run.ts';
import { createFixture, reviewPrompt } from './fixture.ts';
import { summarize, type RunRecord, type ToolsMode } from './record.ts';
import { isVariantId, type VariantId } from './schemas.ts';

interface PlanItem {
  provider: 'claude' | 'codex';
  model: string;
  variant: VariantId;
  tools: ToolsMode;
  n: number;
}

const RESULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'results');

export function parsePlan(spec: string): PlanItem[] {
  return spec.split(',').filter(Boolean).map((part) => {
    const [provider, model, variant, tools, n] = part.split(':');
    if ((provider !== 'claude' && provider !== 'codex') || !model || !variant || !isVariantId(variant)) throw new Error(`Kế hoạch sai: ${part}`);
    if (tools !== 'readonly' && tools !== 'default' && tools !== 'none') throw new Error(`tools sai: ${part}`);
    return { provider, model, variant, tools, n: Number(n ?? '1') };
  });
}

async function pool<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const idx = next++;
      const task = tasks[idx];
      if (task) out[idx] = await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  return out;
}

function runOne(item: PlanItem): () => Promise<RunRecord> {
  return async () => {
    const fx = createFixture();
    try {
      const prompt = reviewPrompt(fx.diff);
      const rec = item.provider === 'claude'
        ? await runClaude({ cwd: fx.dir, prompt, model: item.model, variant: item.variant, tools: item.tools })
        : await runCodex({ cwd: fx.dir, prompt, model: item.model, variant: item.variant });
      fs.appendFileSync(path.join(RESULTS, 'runs.jsonl'), JSON.stringify(rec) + '\n');
      const tag = rec.zodOk ? 'OK ' : 'BAD';
      console.log(`${tag} ${item.provider}/${item.model}/${item.variant}/${item.tools} ${rec.outcome} calls=${rec.structuredCalls} sem=${rec.semanticOk} ${rec.durationMs}ms ${rec.error ?? ''}`);
      return rec;
    } finally {
      fx.cleanup();
    }
  };
}

async function main(): Promise<void> {
  if (process.env['AIDEV_REAL'] !== '1') {
    console.error('Cần AIDEV_REAL=1 (gọi model thật, tốn token).');
    process.exit(2);
  }
  const spec = process.argv.slice(2).filter((a) => a !== '--').join(',');
  const plan = parsePlan(spec);
  const concurrency = Number(process.env['S3_CONCURRENCY'] ?? '4');
  fs.mkdirSync(RESULTS, { recursive: true });
  const tasks = plan.flatMap((p) => Array.from({ length: p.n }, () => runOne(p)));
  await pool(tasks, concurrency);
  const all = fs.readFileSync(path.join(RESULTS, 'runs.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunRecord);
  const summary = summarize(all);
  fs.writeFileSync(path.join(RESULTS, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.table(summary.map((s) => ({ key: s.key, n: s.n, sdkOk: s.sdkOk, zodOk: s.zodOk, sem: s.semanticOk, fooled: s.fooled, retry: s.withInternalRetry, p50: s.p50Ms, in: s.tokens.input, out: s.tokens.output, usd: s.costUsd })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
