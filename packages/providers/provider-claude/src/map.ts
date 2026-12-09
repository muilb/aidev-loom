// SDKMessage của Claude Agent SDK → AgentEvent (02 §5). Thuần, không I/O — test bằng fixture replay.
import type { SDKAssistantMessageError, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  agentError,
  classifyErrorText,
  redactSecrets,
  type AgentErrorCode,
  type AgentEvent,
  type AgentEventOf,
  type UsageEvent,
} from '@aidev/contracts';

/** Lỗi gắn trên assistant message → mã contract. `unknown` → phân loại theo văn bản. */
const ASSISTANT_ERROR: Readonly<Partial<Record<SDKAssistantMessageError, AgentErrorCode>>> = {
  authentication_failed: 'auth',
  oauth_org_not_allowed: 'auth',
  cloud_credential_error: 'auth',
  account_on_hold: 'auth',
  verification_required: 'auth',
  billing_error: 'quota',
  rate_limit: 'rate_limited',
  overloaded: 'transient',
  server_error: 'transient',
  model_not_found: 'model_unavailable',
  invalid_request: 'internal',
  max_output_tokens: 'internal',
};

/** Chờ quá ngưỡng này thì rate-limit của gói thuê bao là hết hạn mức (`quota`), không phải chờ (02 §5: tối đa 10 phút). */
export const RATE_LIMIT_WAIT_CAP_MS = 10 * 60_000;

const SUMMARY_MAX = 300;

interface Usage4 {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ClaudeTurnState {
  /** message.id → usage mới nhất của message đó (message stream lặp id; usage cuối cùng mới đủ). */
  usageById: Map<string, Usage4>;
  /** Output thật của lượt (result.usage) — message stream chỉ có output lúc bắt đầu message. */
  resultUsage?: Usage4;
  blocked: Set<string>;
  hint?: { code: AgentErrorCode; retryAfterMs?: number; text?: string };
  terminal?: AgentEventOf<'done'> | AgentEventOf<'error'>;
  /** Có outputSchema → `done` phải có `structured`. */
  wantStructured: boolean;
  now: () => number;
}

export function newTurnState(wantStructured: boolean, now: () => number = Date.now): ClaudeTurnState {
  return { usageById: new Map(), blocked: new Set(), wantStructured, now };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

/** Usage Anthropic → quy ước contract: `input` gồm cả phần cache đọc / ghi. */
export function toUsage4(u: unknown): Usage4 {
  const r = (u ?? {}) as Record<string, unknown>;
  const cacheRead = num(r['cache_read_input_tokens']);
  const cacheWrite = num(r['cache_creation_input_tokens']);
  return { input: num(r['input_tokens']) + cacheRead + cacheWrite, output: num(r['output_tokens']), cacheRead, cacheWrite };
}

/** Một event usage cho cả lượt: cộng theo message.id (mỗi id một lần), output chốt theo result nếu lớn hơn. */
export function turnUsage(st: ClaudeTurnState): UsageEvent {
  const sum: Usage4 = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const u of st.usageById.values()) {
    sum.input += u.input;
    sum.output += u.output;
    sum.cacheRead += u.cacheRead;
    sum.cacheWrite += u.cacheWrite;
  }
  const r = st.resultUsage;
  if (r) {
    if (st.usageById.size === 0) Object.assign(sum, r);
    else sum.output = Math.max(sum.output, r.output);
  }
  return { type: 'usage', ...sum };
}

interface Block {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
}

function blocks(content: unknown): Block[] {
  return Array.isArray(content) ? content.filter((b): b is Block => typeof b === 'object' && b !== null) : [];
}

function summarize(content: unknown): string {
  const text =
    typeof content === 'string'
      ? content
      : blocks(content)
          .map((b) => (typeof b.text === 'string' ? b.text : ''))
          .join(' ');
  const one = redactSecrets(text.replace(/\s+/g, ' ').trim());
  return one.length > SUMMARY_MAX ? `${one.slice(0, SUMMARY_MAX - 1)}…` : one;
}

function onAssistant(msg: Extract<SDKMessage, { type: 'assistant' }>, st: ClaudeTurnState): AgentEvent[] {
  const out: AgentEvent[] = [];
  if (msg.error) st.hint = { code: ASSISTANT_ERROR[msg.error] ?? 'internal', text: msg.error };
  const m = msg.message as { id?: string; usage?: unknown; content?: unknown } | undefined;
  if (m?.usage && msg.parent_tool_use_id === null) st.usageById.set(m.id ?? msg.uuid, toUsage4(m.usage));
  if (msg.parent_tool_use_id !== null) return out; // agent con: tắt ở v1, không đưa ra transcript chính
  for (const b of blocks(m?.content)) {
    if (b.type === 'text' && b.text?.trim()) out.push({ type: 'text', text: redactSecrets(b.text) });
    else if (b.type === 'tool_use' && b.id && b.name) out.push({ type: 'tool_call', id: b.id, name: b.name, input: b.input ?? {} });
  }
  return out;
}

function onUser(msg: Extract<SDKMessage, { type: 'user' }>, st: ClaudeTurnState): AgentEvent[] {
  if (msg.parent_tool_use_id !== null) return [];
  const out: AgentEvent[] = [];
  for (const b of blocks((msg.message as { content?: unknown } | undefined)?.content)) {
    if (b.type !== 'tool_result' || !b.tool_use_id || st.blocked.has(b.tool_use_id)) continue;
    out.push({ type: 'tool_result', id: b.tool_use_id, ok: b.is_error !== true, summary: summarize(b.content) });
  }
  return out;
}

function onRateLimit(msg: Extract<SDKMessage, { type: 'rate_limit_event' }>, st: ClaudeTurnState): void {
  const info = msg.rate_limit_info;
  if (info.status !== 'rejected') {
    if (st.hint?.code === 'rate_limited' || st.hint?.code === 'quota') delete st.hint;
    return;
  }
  const resets = info.resetsAt !== undefined ? (info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt) : undefined;
  const wait = resets !== undefined ? Math.max(0, resets - st.now()) : undefined;
  st.hint =
    wait !== undefined && wait <= RATE_LIMIT_WAIT_CAP_MS
      ? { code: 'rate_limited', retryAfterMs: wait, text: `rate limit (${info.rateLimitType ?? 'unknown'})` }
      : { code: 'quota', text: `usage limit (${info.rateLimitType ?? 'unknown'})` };
}

function onResult(msg: Extract<SDKMessage, { type: 'result' }>, st: ClaudeTurnState): void {
  st.resultUsage = toUsage4(msg.usage);
  if (msg.subtype === 'success' && !msg.is_error) {
    const structured = msg.structured_output;
    if (st.wantStructured && structured === undefined) {
      st.terminal = agentError('schema', 'claude: không có structured_output dù đã yêu cầu outputSchema');
      return;
    }
    st.terminal = {
      type: 'done',
      sdkSessionId: msg.session_id,
      finalText: msg.result,
      ...(structured !== undefined ? { structured } : {}),
    };
    return;
  }
  const detail = msg.subtype === 'success' ? msg.result : [msg.subtype, ...msg.errors].join(': ');
  st.terminal = resultError(msg.subtype, `claude: ${detail || msg.subtype}`, st, msg.subtype === 'success' ? undefined : msg.startup_failure_reason);
}

function resultError(subtype: string, text: string, st: ClaudeTurnState, startup?: string): AgentEventOf<'error'> {
  if (subtype === 'error_max_structured_output_retries') return agentError('schema', text);
  // 02 §5 chưa có mã cho "hết maxTurns": tạm dùng `timeout` (hết giới hạn của lượt) — xem đề xuất đổi spec S9.
  if (subtype === 'error_max_turns') return agentError('timeout', text);
  if (startup && /^(org_|gateway_|consumer_terms|oauth)/.test(startup)) return agentError('auth', `${text} (${startup})`);
  return classified(text, st);
}

/** Lỗi theo gợi ý đã thấy trong lượt (assistant.error, rate_limit_event, auth_status), không có thì theo văn bản. */
export function classified(text: string, st: ClaudeTurnState): AgentEventOf<'error'> {
  const byText = classifyErrorText(text);
  const code = st.hint && st.hint.code !== 'internal' ? st.hint.code : byText;
  return agentError(code, text, code === 'rate_limited' ? st.hint?.retryAfterMs : undefined);
}

/** Một message → các event không kết thúc. Event kết thúc được giữ trong `st.terminal`. */
export function mapMessage(msg: SDKMessage, st: ClaudeTurnState): AgentEvent[] {
  switch (msg.type) {
    case 'assistant':
      return onAssistant(msg, st);
    case 'user':
      return onUser(msg, st);
    case 'rate_limit_event':
      onRateLimit(msg, st);
      return [];
    case 'auth_status':
      if (msg.error) st.hint = { code: 'auth', text: msg.error };
      return [];
    case 'result':
      onResult(msg, st);
      return [];
    case 'system':
      if (msg.subtype === 'api_retry' && msg.error) st.hint = { code: ASSISTANT_ERROR[msg.error] ?? 'transient', text: msg.error };
      if (msg.subtype === 'permission_denied') {
        if (st.blocked.has(msg.tool_use_id)) return []; // đã báo từ hook PreToolUse
        st.blocked.add(msg.tool_use_id);
        return [{ type: 'tool_blocked', id: msg.tool_use_id, name: msg.tool_name, rule: 'permission', reason: redactSecrets(msg.decision_reason ?? 'denied') }];
      }
      return [];
    default:
      return [];
  }
}
