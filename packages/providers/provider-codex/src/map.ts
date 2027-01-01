// ThreadEvent của Codex SDK → AgentEvent (02 §5). Thuần, không I/O — test bằng fixture replay.
import type { ThreadEvent, ThreadItem } from '@openai/codex-sdk';
import { agentError, classifyErrorText, markDied, redactSecrets, ZERO_USAGE, type AgentEvent, type AgentEventOf, type Usage4, type UsageEvent } from '@aidev/contracts';

const SUMMARY_MAX = 300;

export interface CodexTurnState {
  threadId?: string;
  finalText: string;
  usage?: Usage4;
  completed: boolean;
  failure?: string;
  /** Event `error` cấp stream: KHÔNG kết thúc lượt (CLI báo "Reconnecting… n/5"); chỉ dùng làm chi tiết lỗi. */
  lastStreamError?: string;
  /** item id đã phát tool_call. */
  announced: Set<string>;
  /** Loại event lạ (SDK chuyển nguyên từ CLI) — để phát hiện event mới, ví dụ nén context. */
  unknownTypes: Set<string>;
}

export function newCodexState(): CodexTurnState {
  return { finalText: '', completed: false, announced: new Set(), unknownTypes: new Set() };
}

function clip(text: string): string {
  const one = redactSecrets(text).replace(/\s+/g, ' ').trim(); // che trước: `\s` khớp cả U+FEFF, gộp trước thì khoá bị tách đôi
  return one.length > SUMMARY_MAX ? `${one.slice(0, SUMMARY_MAX - 1)}…` : one;
}

function toolOf(item: ThreadItem): { name: string; input: unknown } | undefined {
  switch (item.type) {
    case 'command_execution':
      return { name: 'shell', input: { command: item.command } };
    case 'file_change':
      return { name: 'apply_patch', input: { changes: item.changes } };
    case 'mcp_tool_call':
      return { name: `mcp:${item.server}/${item.tool}`, input: item.arguments };
    case 'web_search':
      return { name: 'web_search', input: { query: item.query } };
    default:
      return undefined;
  }
}

function resultOf(item: ThreadItem): { ok: boolean; summary: string } | undefined {
  switch (item.type) {
    case 'command_execution':
      return { ok: item.status === 'completed' && (item.exit_code ?? 0) === 0, summary: clip(item.aggregated_output) };
    case 'file_change':
      return { ok: item.status === 'completed', summary: item.changes.map((c) => `${c.kind} ${c.path}`).join(', ') };
    case 'mcp_tool_call':
      return { ok: item.status === 'completed', summary: clip(item.error?.message ?? '') };
    case 'web_search':
      return { ok: true, summary: '' };
    default:
      return undefined;
  }
}

function onItem(item: ThreadItem, completed: boolean, st: CodexTurnState): AgentEvent[] {
  if (item.type === 'agent_message') {
    if (!completed) return [];
    st.finalText = item.text;
    return item.text.trim() ? [{ type: 'text', text: redactSecrets(item.text) }] : [];
  }
  const out: AgentEvent[] = [];
  const tool = toolOf(item);
  if (!tool) return out; // reasoning, todo_list, error (cảnh báo không chặn)
  if (!st.announced.has(item.id)) {
    st.announced.add(item.id);
    out.push({ type: 'tool_call', id: item.id, ...tool });
  }
  if (completed && item.type === 'file_change' && item.status === 'failed') {
    // Codex luôn chạy chỉ đọc nên sửa file không áp được là bị chặn (F07 R8). Ghi bằng shell thì sandbox của máy chặn, thấy ở kết quả lệnh.
    out.push({ type: 'tool_blocked', id: item.id, name: 'apply_patch', rule: 'profile', reason: 'codex: chỉ đọc, không sửa được file' });
    return out;
  }
  const res = completed ? resultOf(item) : undefined;
  if (res) out.push({ type: 'tool_result', id: item.id, ...res });
  return out;
}

/**
 * Usage Codex → quy ước contract. `input_tokens` của OpenAI đã GỒM `cached_input_tokens` (đo thật, S9) và
 * `cache_write_input_tokens` (T-06-53: codex-rs lấy nguyên `input_tokens_details.cache_write_tokens` của Responses API,
 * TUI tính phần input khác = input − cached − cache_write). Lượt cache nguội ghi gần hết input vào cache là đúng.
 */
export function codexUsage(u: Partial<Record<string, number>> | null | undefined): Usage4 {
  const n = (k: string) => Math.max(0, Math.round(u?.[k] ?? 0));
  const input = n('input_tokens');
  const cacheRead = Math.min(n('cached_input_tokens'), input);
  const cacheWrite = Math.min(n('cache_write_input_tokens'), input - cacheRead);
  return { input, output: n('output_tokens'), cacheRead, cacheWrite };
}

/** Một event → các event không kết thúc; trạng thái kết thúc ghi vào `st`. */
export function mapThreadEvent(ev: ThreadEvent, st: CodexTurnState): AgentEvent[] {
  switch (ev.type) {
    case 'thread.started':
      if (!ev.thread_id || st.threadId === ev.thread_id) return [];
      st.threadId = ev.thread_id;
      return [{ type: 'provider_session', sdkSessionId: ev.thread_id }];
    case 'turn.started':
      return [];
    case 'item.started':
    case 'item.updated':
      return onItem(ev.item, false, st);
    case 'item.completed':
      return onItem(ev.item, true, st);
    case 'turn.completed':
      st.completed = true;
      st.usage = codexUsage(ev.usage as unknown as Record<string, number>);
      return [];
    case 'turn.failed':
      st.failure = `codex: ${ev.error.message}`;
      return [];
    case 'error':
      st.lastStreamError = ev.message;
      return [];
    default:
      st.unknownTypes.add(String((ev as { type?: unknown }).type));
      return [];
  }
}

/**
 * Usage cuối lượt (02 §5). `turn.completed.usage` là tổng CỘNG DỒN của thread (S9: lượt resume gồm cả lượt trước)
 * → `session_total`; kernel trừ mốc. Codex không báo usage theo từng lần gọi model, nên không có `call` khi lượt
 * xong; lượt lỗi / bị dừng → một `call` bằng 0 (provider phải phát ít nhất một usage).
 */
export function codexTurnUsage(st: CodexTurnState): UsageEvent {
  return st.usage ? { type: 'usage', scope: 'session_total', ...st.usage } : { type: 'usage', scope: 'call', ...ZERO_USAGE };
}

/** API từ chối `outputSchema` (400). Câu lỗi chép tên trường của schema, nên phải nhận ra trước khi phân loại theo chữ. */
const SCHEMA_REJECTED = /\binvalid_json_schema\b/;

/** Lỗi từ văn bản (Codex không có mã lỗi có cấu trúc). Schema bị từ chối → `internal`: không thử lại, bước báo `config_error` (02 §5, F07 R3). */
export function codexError(text: string): AgentEventOf<'error'> {
  return agentError(SCHEMA_REJECTED.test(text) ? 'internal' : classifyErrorText(text), text);
}

/** Lượt đứt mà không có `turn.completed` hay `turn.failed`. API từ chối schema thì vẫn là lỗi cấu hình, dù tiến trình đã mở phiên. */
export function codexCut(text: string, st: CodexTurnState): AgentEventOf<'error'> {
  return markDied(codexError(text), st.threadId !== undefined && !SCHEMA_REJECTED.test(text));
}

/**
 * 02 §5, AC-06-36: Codex exec báo rõ thread resume không còn bằng lỗi JSON-RPC của `thread/resume` (ghi từ CLI thật
 * 0.174: "thread/resume failed: no rollout found for thread id <id> (code -32600)"). Chỉ nhận khi id trong lỗi đúng là
 * `resumeSessionId` của lượt — lỗi khác (mạng, HTTP 500, thông điệp lạ) đi qua `codexError` như cũ.
 */
export function isResumeMissing(text: string, resumeSessionId: string | undefined): boolean {
  if (!resumeSessionId) return false;
  const m = /thread\/resume failed: no rollout found for thread id (\S+)/.exec(text);
  return m?.[1] === resumeSessionId;
}

/** Event kết thúc khi lượt chạy hết (không abort / timeout). */
export function codexTerminal(st: CodexTurnState, wantStructured: boolean): AgentEventOf<'done'> | AgentEventOf<'error'> {
  if (st.failure) return codexError(st.failure);
  if (!st.completed) return codexCut(`codex: lượt kết thúc mà không có turn.completed${st.lastStreamError ? ` (${st.lastStreamError})` : ''}`, st);
  const base = { type: 'done' as const, sdkSessionId: st.threadId ?? '', finalText: st.finalText };
  if (!st.threadId) return agentError('internal', 'codex: không có thread id');
  if (!wantStructured) return base;
  try {
    return { ...base, structured: JSON.parse(st.finalText) as unknown };
  } catch {
    return agentError('schema', 'codex: câu trả lời không phải JSON dù đã yêu cầu outputSchema');
  }
}
