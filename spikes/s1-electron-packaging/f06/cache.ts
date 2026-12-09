// F06 R13/R14 — đo cache: (1) tỉ lệ cache trong một bước nhiều vòng; (2) cache ở lần gọi đầu của bước thứ hai
// chạy ở thư mục khác (worktree khác), so hai cấu hình:
//  (a) preset + append cố định + excludeDynamicSections: true, memory ở message đầu;
//  (b) memory nằm trong append, không excludeDynamicSections.
import { randomUUID } from 'node:crypto';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, brief, report, run, tempDir } from './lib.ts';
import type { RunSummary } from './lib.ts';

const TOOLS = ['Read', 'Glob', 'Grep'];
const TASK =
  'Task: use the Read tool to read a.txt, then b.txt, then c.txt — exactly one Read call per message, in that order. ' +
  'Then reply with only the three words you read, joined by "-".';

function worktree(step: number): string {
  const words = step === 1 ? ['alpha', 'bravo', 'charlie'] : ['delta', 'echo', 'foxtrot'];
  return tempDir(`cache-wt${step}`, { 'a.txt': words[0] ?? '', 'b.txt': words[1] ?? '', 'c.txt': words[2] ?? '' });
}

function memory(step: number): string {
  return step === 1
    ? '- Repo uses pnpm workspaces.\n- Prefer small commits.\n- Reviewer feedback: none yet.'
    : '- Repo targets Windows only.\n- Tests live next to sources.\n- Reviewer feedback: fix lint in kernel.';
}

function optionsFor(config: 'a' | 'b', roleAppend: string, step: number, cwd: string): { options: Options; prompt: string } {
  const common = { tools: TOOLS, allowedTools: TOOLS, maxTurns: 8 };
  if (config === 'a') {
    return {
      options: baseOptions(cwd, {
        ...common,
        systemPrompt: { type: 'preset', preset: 'claude_code', append: roleAppend, excludeDynamicSections: true },
      }),
      prompt: `<memory>\n${memory(step)}\n</memory>\n${TASK}`,
    };
  }
  return {
    options: baseOptions(cwd, {
      ...common,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: `${roleAppend}\n<memory>\n${memory(step)}\n</memory>` },
    }),
    prompt: TASK,
  };
}

async function pair(config: 'a' | 'b'): Promise<RunSummary[]> {
  // Nonce trong append: phần đầu system prompt là duy nhất cho lần đo → bước 1 phải ghi cache, bước 2 mới đọc được.
  const roleAppend = `You are the aidev "implementer" role (profile default, run ${randomUUID()}). Follow the task exactly.`;
  const out: RunSummary[] = [];
  for (const step of [1, 2]) {
    const { options, prompt } = optionsFor(config, roleAppend, step, worktree(step));
    out.push(await run(`${config}-step${step}`, prompt, options));
  }
  return out;
}

const results = [...(await pair('a')), ...(await pair('b'))];
report('cache', results.map(brief));
