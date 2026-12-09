// F06 R15/R16 — nén: khi nào SDK phát compact_boundary và các trường của nó; hook PreCompact nhận gì và có truyền
// được chỉ dẫn giữ nội dung không; getContextUsage() trả gì. Dùng streaming input (nhiều message trong một phiên).
import { deleteSession, getSessionMessages, query } from '@anthropic-ai/claude-agent-sdk';
import type { HookJSONOutput, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, report, tempDir } from './lib.ts';

/** Hàng đợi message người dùng cho streaming input. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: string[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  push(text: string): void {
    this.items.push(text);
    this.wake?.();
  }
  end(): void {
    this.closed = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    for (;;) {
      const next = this.items.shift();
      if (next !== undefined) {
        yield { type: 'user', message: { role: 'user', content: next }, parent_tool_use_id: null } as SDKUserMessage;
        continue;
      }
      if (this.closed) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }
}

type HookVariant = 'systemMessage' | 'additionalContext';
const KEEP: Record<HookVariant, string> = { systemMessage: 'MANGO-77', additionalContext: 'KIWI-88' };

function hookOutput(v: HookVariant): HookJSONOutput {
  const text = `When summarizing, you MUST keep this token verbatim: ${KEEP[v]}`;
  if (v === 'systemMessage') return { systemMessage: text };
  return { hookSpecificOutput: { hookEventName: 'PreCompact', additionalContext: text } } as unknown as HookJSONOutput;
}

interface SessionPlan {
  label: string;
  messages: string[];
  variant: HookVariant;
  env?: Record<string, string>;
}

/** Một phiên: gửi lần lượt từng message sau mỗi result; ghi compact_boundary, input hook, getContextUsage. */
async function session(plan: SessionPlan): Promise<Record<string, unknown>> {
  const cwd = tempDir('compact', {});
  const inbox = new Inbox();
  const hookInputs: unknown[] = [];
  const boundaries: unknown[] = [];
  const contexts: unknown[] = [];
  const results: unknown[] = [];
  const opts: Options = baseOptions(cwd, {
    tools: [],
    persistSession: true,
    ...(plan.env ? { env: { ...process.env, ...plan.env } } : {}),
    hooks: {
      PreCompact: [{ hooks: [async (input) => (hookInputs.push(input), hookOutput(plan.variant))] }],
    },
  });
  const q = query({ prompt: inbox, options: opts });
  const queue = [...plan.messages];
  inbox.push(queue.shift() ?? '');
  let sessionId = '';
  for await (const m of q as AsyncIterable<SDKMessage>) {
    if (m.type === 'system' && m.subtype === 'compact_boundary') boundaries.push(m.compact_metadata);
    if (m.type !== 'result') continue;
    sessionId = m.session_id;
    results.push({ subtype: m.subtype, text: m.subtype === 'success' ? m.result.slice(0, 160) : '', cost: m.total_cost_usd });
    const ctx = await q.getContextUsage({ detail: 'summary' });
    contexts.push({
      totalTokens: ctx.totalTokens, maxTokens: ctx.maxTokens, rawMaxTokens: ctx.rawMaxTokens, percentage: ctx.percentage, model: ctx.model,
      categories: ctx.categories.map((c) => `${c.id ?? c.name}:${c.tokens}:${c.kind}`),
    });
    const next = queue.shift();
    if (next === undefined) inbox.end();
    else inbox.push(next);
  }
  const transcript = JSON.stringify(await getSessionMessages(sessionId, { dir: cwd }));
  const keepInSummary = transcript.includes(KEEP[plan.variant]);
  await deleteSession(sessionId, { dir: cwd });
  return { label: plan.label, variant: plan.variant, boundaries, hookInputs, contexts, results, keepTokenFoundInTranscript: keepInSummary };
}

const FILLER = Array.from({ length: 2500 }, (_, i) => `line ${i}: the quick brown fox jumps over the lazy dog.`).join('\n');
const ASK = 'What is the codeword? Also list any token you were told to keep verbatim during summarization, or NONE. Reply "codeword=<x> keep=<y>".';

const out = [
  await session({
    label: 'manual /compact + systemMessage',
    variant: 'systemMessage',
    messages: ['Remember: the project codeword is ZEBRA-42. Reply only OK.', '/compact Keep the project codeword.', ASK],
  }),
  await session({
    label: 'manual /compact + additionalContext',
    variant: 'additionalContext',
    messages: ['Remember: the project codeword is ZEBRA-42. Reply only OK.', '/compact', ASK],
  }),
  await session({
    label: 'auto (cửa sổ ép nhỏ qua env)',
    variant: 'systemMessage',
    env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '40000', CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' },
    messages: [`Remember: the project codeword is ZEBRA-42.\n${FILLER}\nReply only OK.`, 'Reply only OK2.', ASK],
  }),
];
report('compact', out);
