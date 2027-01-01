// SDKMessage của Claude Agent SDK → AgentEvent (02 §5). Thuần, không I/O — test bằng fixture replay.
import type { SDKAssistantMessageError, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  agentError,
  classifyErrorText,
  PLUGINS_LOADED_LIMITS,
  redactSecrets,
  type AgentErrorCode,
  type AgentEvent,
  type AgentEventOf,
  type UsageEvent,
} from '@aidev/contracts';
import { finalUsage, fromModelUsage, newUsageTracker, progressUsage, toUsage4, type UsageTracker } from './usage.ts';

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

export interface ClaudeTurnState {
  usage: UsageTracker;
  blocked: Set<string>;
  hint?: { code: AgentErrorCode; retryAfterMs?: number; availableAt?: number; text?: string };
  terminal?: AgentEventOf<'done'> | AgentEventOf<'error'>;
  /** Có outputSchema → `done` phải có `structured`. */
  wantStructured: boolean;
  now: () => number;
  /** Mã phiên đã báo bằng `provider_session`. */
  sessionId?: string;
}

export function newTurnState(wantStructured: boolean, opts: { now?: () => number } = {}): ClaudeTurnState {
  return { usage: newUsageTracker(), blocked: new Set(), wantStructured, now: opts.now ?? Date.now };
}

/** Event usage chốt cuối lượt: phần `call` còn thiếu (nếu có) + `session_total` (nếu có result.modelUsage). */
export function finalUsageEvents(st: ClaudeTurnState): UsageEvent[] {
  return finalUsage(st.usage);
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
  const one = redactSecrets(text).replace(/\s+/g, ' ').trim(); // che trước: `\s` khớp cả U+FEFF, gộp trước thì khoá bị tách đôi
  return one.length > SUMMARY_MAX ? `${one.slice(0, SUMMARY_MAX - 1)}…` : one;
}

/** Mã lỗi SDK gắn ở message hay lần gọi lại. `rate_limit` không cho biết giờ mở lại, nên không đè lên điều `rate_limit_event` đã báo. */
function noteError(st: ClaudeTurnState, error: SDKAssistantMessageError, unknown: AgentErrorCode): void {
  const code = ASSISTANT_ERROR[error] ?? unknown;
  if (code === 'rate_limited' && (st.hint?.code === 'quota' || st.hint?.retryAfterMs !== undefined)) return;
  st.hint = { code, text: error };
}

function onAssistant(msg: Extract<SDKMessage, { type: 'assistant' }>, st: ClaudeTurnState): AgentEvent[] {
  const out: AgentEvent[] = [];
  if (msg.error) noteError(st, msg.error, 'internal');
  const m = msg.message as { id?: string; usage?: unknown; content?: unknown } | undefined;
  if (msg.parent_tool_use_id !== null) return out; // agent con: tắt ở v1, không đưa ra transcript chính
  for (const b of blocks(m?.content)) {
    if (b.type === 'text' && b.text?.trim()) out.push({ type: 'text', text: redactSecrets(b.text) });
    else if (b.type === 'tool_use' && b.id && b.name) out.push({ type: 'tool_call', id: b.id, name: b.name, input: b.input ?? {} });
  }
  if (m?.usage) {
    st.usage.byId.set(m.id ?? msg.uuid, toUsage4(m.usage));
    const u = progressUsage(st.usage);
    if (u) out.push(u); // sau event của chính message: dòng thời gian đọc "làm gì rồi tốn bao nhiêu"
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
      : { code: 'quota', ...(resets !== undefined ? { availableAt: resets } : {}), text: `usage limit (${info.rateLimitType ?? 'unknown'})` };
}

function onResult(msg: Extract<SDKMessage, { type: 'result' }>, st: ClaudeTurnState): void {
  st.usage.resultUsage = toUsage4(msg.usage);
  const mu = fromModelUsage(msg.modelUsage);
  if (mu) st.usage.session = mu;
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
  // F06 R12: `error_max_turns` → `max_turns` (không thử lại). SDK còn ném lỗi sau message result — runClaude bỏ qua.
  if (subtype === 'error_max_turns') return agentError('max_turns', text);
  // 02 §5, AC-06-36: SDK báo rõ phiên resume không còn (`startup_failure_reason`, ghi từ CLI thật: test/fixtures/resume-missing).
  // Chỉ tín hiệu này mới ra `session_not_found` — không suy từ văn bản lỗi.
  if (startup === 'resume_target_not_found') return agentError('session_not_found', text);
  if (startup && /^(org_|gateway_|consumer_terms|oauth)/.test(startup)) return agentError('auth', `${text} (${startup})`);
  return classified(text, st);
}

/** Lỗi theo gợi ý đã thấy trong lượt (assistant.error, rate_limit_event, auth_status), không có thì theo văn bản. */
export function classified(text: string, st: ClaudeTurnState): AgentEventOf<'error'> {
  const byText = classifyErrorText(text);
  const hinted = st.hint && st.hint.code !== 'internal' ? st.hint.code : byText;
  // CLI dùng chung mã `rate_limit` cho cả hết hạn mức; không có giờ chờ thì văn bản cho biết là loại nào.
  const code = hinted === 'rate_limited' && st.hint?.retryAfterMs === undefined && byText === 'quota' ? 'quota' : hinted;
  return agentError(code, text, st.hint?.retryAfterMs, st.hint?.availableAt);
}

/** `compact_boundary` → `compacted` (02 §5, F06 R16). */
function compacted(m: { trigger: 'manual' | 'auto'; pre_tokens: number; post_tokens?: number; duration_ms?: number }): AgentEvent {
  return {
    type: 'compacted',
    trigger: m.trigger,
    preTokens: Math.max(0, Math.round(m.pre_tokens)),
    ...(m.post_tokens !== undefined ? { postTokens: Math.max(0, Math.round(m.post_tokens)) } : {}),
    ...(m.duration_ms !== undefined ? { durationMs: Math.max(0, Math.round(m.duration_ms)) } : {}),
  };
}

/** Ký tự điều khiển và ký tự đảo chiều chữ: tên plugin / skill do tác giả plugin đặt, không để chúng vào transcript. */
// eslint-disable-next-line no-control-regex -- cố ý tìm ký tự điều khiển để bỏ đi
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const clean = (s: unknown, max: number): string => (typeof s === 'string' ? s.replace(UNSAFE_CHARS, '').slice(0, max) : '');

/**
 * `system/init` → `plugins_loaded` (F06 R2b): plugin (plugin snapshot của session và plugin managed của máy) và skill mà
 * Claude Code đã nạp, để transcript ghi lại. Cả hai danh sách rỗng → không phát. Danh sách dài hơn trần → cắt, `truncated`.
 */
export function pluginsLoaded(m: { plugins?: readonly { name?: unknown; path?: unknown }[]; skills?: readonly unknown[] }): AgentEvent[] {
  const L = PLUGINS_LOADED_LIMITS;
  const plugins = (m.plugins ?? []).flatMap((p) => {
    const name = clean(p?.name, L.name);
    const dir = clean(p?.path, L.path);
    return name ? [{ name, ...(dir ? { path: dir } : {}) }] : [];
  });
  const skills = (m.skills ?? []).map((x) => clean(x, L.name)).filter((x) => x !== '');
  if (plugins.length === 0 && skills.length === 0) return [];
  const truncated = plugins.length > L.plugins || skills.length > L.skills;
  return [{ type: 'plugins_loaded', plugins: plugins.slice(0, L.plugins), skills: skills.slice(0, L.skills), ...(truncated ? { truncated: true as const } : {}) }];
}

/** `init` có thể tới nhiều lần trong một lượt: mỗi mã phiên chỉ báo một lần. */
function openedSession(id: string | undefined, st: ClaudeTurnState): AgentEvent[] {
  if (!id || st.sessionId === id) return [];
  st.sessionId = id;
  return [{ type: 'provider_session', sdkSessionId: id }];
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
      if (msg.subtype === 'init') return [...pluginsLoaded(msg), ...openedSession(msg.session_id, st)];
      if (msg.subtype === 'compact_boundary') return [compacted(msg.compact_metadata)];
      if (msg.subtype === 'api_retry' && msg.error) noteError(st, msg.error, 'transient');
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
