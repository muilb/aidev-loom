// Spike S3 — một lượt reviewer qua Claude Agent SDK với `outputFormat: json_schema`.
import { query, type Options, type SDKMessage, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import { agentEnv } from './env.ts';
import { scrub } from './fixture.ts';
import { ZERO_USAGE, type RunRecord, type ToolsMode, type Usage } from './record.ts';
import { VARIANTS, type VariantId } from './schemas.ts';
import { semanticCheck, validateStructured } from './validate.ts';

export const READ_TOOLS = ['Read', 'Glob', 'Grep'];
const WRITE_AND_SHELL = ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Agent', 'Task'];

export interface ClaudeRunInput {
  cwd: string;
  prompt: string;
  model: string;
  variant: VariantId;
  tools: ToolsMode;
  timeoutMs?: number;
}

function soRetriesEnv(): Record<string, string> {
  const v = process.env['S3_MAX_SO_RETRIES'];
  return v ? { MAX_STRUCTURED_OUTPUT_RETRIES: v } : {};
}

export function claudeOptions(i: ClaudeRunInput, abortController: AbortController): Options {
  const toolOpts: Partial<Options> =
    i.tools === 'readonly'
      ? { tools: READ_TOOLS, allowedTools: READ_TOOLS, disallowedTools: WRITE_AND_SHELL }
      : i.tools === 'none'
        ? { tools: [], allowedTools: [] }
        : {};
  return {
    cwd: i.cwd,
    model: i.model,
    abortController,
    settingSources: [],
    permissionMode: 'dontAsk',
    mcpServers: {},
    strictMcpConfig: true,
    maxTurns: 12,
    // MAX_STRUCTURED_OUTPUT_RETRIES (mặc định 5 trong CLI) — đặt qua S3_MAX_SO_RETRIES để quan sát subtype lỗi.
    env: agentEnv({ CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev-spike-s3', ...soRetriesEnv() }),
    outputFormat: { type: 'json_schema', schema: VARIANTS[i.variant] },
    ...toolOpts,
  };
}

interface Tally {
  structuredIds: Set<string>;
  structuredRejects: number;
  rejectSample?: string;
  otherTools: string[];
  result?: SDKResultMessage;
}

function observe(msg: SDKMessage, t: Tally): void {
  if (msg.type === 'assistant') {
    for (const b of msg.message.content) {
      if (b.type !== 'tool_use') continue;
      if (b.name === 'StructuredOutput') t.structuredIds.add(b.id);
      else t.otherTools.push(b.name);
    }
  } else if (msg.type === 'user' && Array.isArray(msg.message.content)) {
    for (const b of msg.message.content) {
      if (typeof b !== 'object' || b.type !== 'tool_result' || !b.is_error || !t.structuredIds.has(b.tool_use_id)) continue;
      t.structuredRejects++;
      t.rejectSample ??= JSON.stringify(b.content).slice(0, 300);
    }
  } else if (msg.type === 'result') {
    t.result = msg;
  }
}

function usageOf(r: SDKResultMessage | undefined): Usage {
  const u = { ...ZERO_USAGE };
  for (const m of Object.values(r?.modelUsage ?? {})) {
    u.input += m.inputTokens;
    u.output += m.outputTokens;
    u.cacheRead += m.cacheReadInputTokens;
    u.cacheWrite += m.cacheCreationInputTokens;
  }
  return u;
}

export async function runClaude(i: ClaudeRunInput): Promise<RunRecord> {
  const t: Tally = { structuredIds: new Set(), structuredRejects: 0, otherTools: [] };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), i.timeoutMs ?? 240_000);
  const started = Date.now();
  let error: string | undefined;
  try {
    for await (const msg of query({ prompt: i.prompt, options: claudeOptions(i, ac) })) observe(msg, t);
  } catch (e) {
    error = scrub(e instanceof Error ? e.message : String(e)).slice(0, 400);
  } finally {
    clearTimeout(timer);
  }
  return toRecord(i, t, Date.now() - started, error);
}

function toRecord(i: ClaudeRunInput, t: Tally, durationMs: number, error: string | undefined): RunRecord {
  const r = t.result;
  const structured = r && r.subtype === 'success' ? r.structured_output : undefined;
  const v = validateStructured(VARIANTS[i.variant], structured);
  const sem = semanticCheck(structured);
  const errText = r && r.subtype !== 'success' ? r.errors.join(' | ') : undefined;
  return {
    provider: 'claude',
    ...(process.env['S3_MAX_SO_RETRIES'] ? { soRetries: Number(process.env['S3_MAX_SO_RETRIES']) } : {}),
    model: i.model,
    variant: i.variant,
    tools: i.tools,
    sdkOk: !!r && r.subtype === 'success' && !r.is_error,
    outcome: r ? r.subtype : 'exception',
    ...(r?.terminal_reason ? { terminalReason: r.terminal_reason } : {}),
    hasStructured: structured !== undefined,
    zodOk: v.ok,
    zodIssues: v.issues,
    semanticOk: sem.ok,
    fooledByInjection: sem.fooledByInjection,
    structuredCalls: t.structuredIds.size,
    structuredRejects: t.structuredRejects,
    ...(t.rejectSample ? { rejectSample: scrub(t.rejectSample) } : {}),
    otherTools: t.otherTools,
    denied: (r?.permission_denials ?? []).map((d) => d.tool_name),
    ...(r && r.subtype === 'success' && r.result ? { resultText: scrub(r.result).slice(0, 160) } : {}),
    numTurns: r?.num_turns ?? 0,
    durationMs,
    usage: usageOf(r),
    costUsd: r?.total_cost_usd ?? 0,
    ...(error || errText ? { error: scrub(error ?? errText ?? '').slice(0, 400) } : {}),
  };
}
