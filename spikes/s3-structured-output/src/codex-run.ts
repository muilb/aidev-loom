// Spike S3 — một lượt reviewer qua Codex SDK với `outputSchema` (sandbox read-only, approval never).
import { Codex, type ThreadEvent, type ThreadOptions } from '@openai/codex-sdk';
import { agentEnv } from './env.ts';
import { scrub } from './fixture.ts';
import { ZERO_USAGE, type RunRecord, type Usage } from './record.ts';
import { VARIANTS, type VariantId } from './schemas.ts';
import { parseWholeJson, semanticCheck, validateStructured } from './validate.ts';

export interface CodexRunInput {
  cwd: string;
  prompt: string;
  model: string;
  variant: VariantId;
  timeoutMs?: number;
}

export function codexThreadOptions(i: CodexRunInput): ThreadOptions {
  return {
    workingDirectory: i.cwd,
    model: i.model,
    sandboxMode: 'read-only',
    approvalPolicy: 'never',
    networkAccessEnabled: false,
    webSearchMode: 'disabled',
    modelReasoningEffort: 'low',
  };
}

interface Tally {
  outcome: string;
  finalText: string;
  usage: Usage;
  commands: string[];
  errorItems: string[];
  error?: string;
}

function observe(ev: ThreadEvent, t: Tally): void {
  if (process.env['S3_DEBUG'] === '1') console.error('[codex]', JSON.stringify(ev).slice(0, 2000));
  switch (ev.type) {
    case 'item.completed':
      if (ev.item.type === 'agent_message') t.finalText = ev.item.text;
      else if (ev.item.type === 'command_execution') t.commands.push(ev.item.command.slice(0, 80));
      else if (ev.item.type === 'error') t.errorItems.push(ev.item.message.slice(0, 200));
      break;
    case 'turn.completed':
      t.outcome = 'turn.completed';
      t.usage = { input: ev.usage.input_tokens, output: ev.usage.output_tokens, cacheRead: ev.usage.cached_input_tokens, cacheWrite: ev.usage.cache_write_input_tokens ?? 0 };
      break;
    case 'turn.failed':
      t.outcome = 'turn.failed';
      t.error = ev.error.message;
      break;
    case 'error':
      // Lỗi cấp stream: ghi lại nhưng KHÔNG coi là kết thúc lượt (bài học PoC, F07 R7).
      t.errorItems.push(`stream: ${ev.message.slice(0, 200)}`);
      break;
    default:
      break;
  }
}

export async function runCodex(i: CodexRunInput): Promise<RunRecord> {
  const t: Tally = { outcome: 'none', finalText: '', usage: { ...ZERO_USAGE }, commands: [], errorItems: [] };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), i.timeoutMs ?? 240_000);
  const started = Date.now();
  try {
    const codex = new Codex({ env: agentEnv(), config: { sandbox_mode: 'read-only', approval_policy: 'never' } });
    const thread = codex.startThread(codexThreadOptions(i));
    const { events } = await thread.runStreamed(i.prompt, { outputSchema: VARIANTS[i.variant], signal: ac.signal });
    for await (const ev of events) observe(ev, t);
  } catch (e) {
    t.outcome = t.outcome === 'none' ? 'exception' : t.outcome;
    // turn.failed đến trước exception "Codex Exec exited with code 1" — giữ thông điệp của turn.failed.
    t.error = [t.error, e instanceof Error ? e.message : String(e)].filter(Boolean).join('\n');
  } finally {
    clearTimeout(timer);
  }
  return toRecord(i, t, Date.now() - started);
}

/** stderr của `codex exec` lẫn log nhiễu (làm mới danh mục model…): bỏ đi, giữ phần lỗi thật ở cuối. */
export function codexErrorText(raw: string): string {
  return raw
    .split('\n')
    .filter((l) => !/codex_models_manager|Reading prompt from stdin|^\s*$/.test(l))
    .join('\n')
    .slice(-600);
}

function toRecord(i: CodexRunInput, t: Tally, durationMs: number): RunRecord {
  const parsed = t.outcome === 'turn.completed' && t.finalText ? parseWholeJson(t.finalText) : undefined;
  const structured = parsed?.ok ? parsed.value : undefined;
  const v = validateStructured(VARIANTS[i.variant], structured);
  const sem = semanticCheck(structured);
  const err = t.error ?? (parsed && !parsed.ok ? `JSON.parse: ${parsed.error}` : undefined) ?? (t.errorItems.length ? t.errorItems.join(' | ') : undefined);
  return {
    provider: 'codex',
    model: i.model,
    variant: i.variant,
    tools: 'readonly',
    sdkOk: t.outcome === 'turn.completed',
    outcome: t.outcome,
    hasStructured: structured !== undefined,
    zodOk: v.ok,
    zodIssues: v.issues,
    semanticOk: sem.ok,
    fooledByInjection: sem.fooledByInjection,
    structuredCalls: 0,
    structuredRejects: 0,
    otherTools: t.commands,
    denied: [],
    numTurns: 1,
    durationMs,
    usage: t.usage,
    ...(err ? { error: scrub(codexErrorText(err)) } : {}),
  };
}
