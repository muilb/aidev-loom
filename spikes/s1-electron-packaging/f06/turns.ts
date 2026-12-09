// F06 R12 — lượt: maxTurns → error_max_turns; taskBudget (alpha) có dùng được không;
// interrupt() / abortController / close() dừng trong ≤ 5 s không.
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Options, Query } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, brief, emptySummary, record, report, run, tempDir } from './lib.ts';

const TOOLS = ['Read'];
const FILES = { 'a.txt': 'one', 'b.txt': 'two', 'c.txt': 'three', 'd.txt': 'four', 'e.txt': 'five' };
const FIVE_READS =
  'Use the Read tool to read a.txt, b.txt, c.txt, d.txt, e.txt — exactly one Read call per message, in order. ' +
  'Then reply with the five words joined by "-".';
const LONG = 'Write a detailed 1500-word essay about the history of rivers. Do not use any tools.';

async function maxTurns(): Promise<unknown> {
  const s = await run('maxTurns=3 (cần 6 vòng)', FIVE_READS, baseOptions(tempDir('turns', FILES), { tools: TOOLS, allowedTools: TOOLS, maxTurns: 3 }));
  return { ...brief(s), apiCalls: s.calls.length };
}

async function taskBudget(model?: string): Promise<unknown> {
  const extra: Options = { tools: TOOLS, allowedTools: TOOLS, maxTurns: 8, taskBudget: { total: 20_000 }, ...(model ? { model } : {}) };
  const s = await run(`taskBudget 20000 ${model ?? ''}`.trim(), FIVE_READS, baseOptions(tempDir('budget', FILES), extra));
  return brief(s);
}

type StopKind = 'interrupt' | 'abort' | 'close';

/** Bắt đầu một câu trả lời dài; khi thấy token đầu tiên thì dừng theo `kind`, đo thời gian tới khi iterator kết thúc. */
async function stopTiming(kind: StopKind): Promise<unknown> {
  const abortController = new AbortController();
  const q: Query = query({
    prompt: LONG,
    options: baseOptions(tempDir('stop', {}), { tools: [], maxTurns: 1, includePartialMessages: true, abortController }),
  });
  const s = emptySummary(kind);
  let stopAt = 0;
  let error = '';
  try {
    for await (const m of q) {
      record(s, m);
      if (!stopAt && m.type === 'stream_event') {
        stopAt = performance.now();
        if (kind === 'interrupt') void q.interrupt();
        else if (kind === 'abort') abortController.abort();
        else q.close();
      }
    }
  } catch (e) {
    error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  const endAt = performance.now();
  return {
    kind,
    stopToEndMs: stopAt ? Math.round(endAt - stopAt) : null,
    resultSubtype: s.subtype || null,
    error: error.slice(0, 200) || null,
    costUsd: s.costUsd,
  };
}

async function stopRepeat(n: number): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let i = 0; i < n; i++) for (const k of ['interrupt', 'abort', 'close'] as const) out.push(await stopTiming(k));
  return out;
}

// F06_ONLY=stop: chỉ đo thời gian dừng, lặp 3 lần.
if (process.env['F06_ONLY'] === 'stop') {
  report('turns-stop', await stopRepeat(3));
} else {
  report('turns', {
    maxTurns: await maxTurns(),
    taskBudgetHaiku: await taskBudget(),
    taskBudgetSonnet: await taskBudget('sonnet'),
    stop: await stopRepeat(1),
  });
}
