// Mô hình hiển thị transcript (F03 R4): gộp các mục `TranscriptEntry` của engine thành dòng hiển thị.
// Thuần (không React) để test và dùng lại cho khung chat (F04, T-04-20). UI không tự tính lại dữ liệu engine:
// chỉ ghép cặp tool_call ↔ tool_result / tool_blocked theo `id`, cộng `usage` vào dòng mở lượt và ẩn `done`.
import type { AgentChoice, AgentErrorCode, AttachmentRef, TranscriptEntry, Usage4 } from '@aidev/contracts';
import type { ReactNode } from 'react';

export type ToolStatus = 'pending' | 'ok' | 'failed' | 'blocked';

export interface ToolRow {
  kind: 'tool';
  key: string;
  callId: string;
  name: string;
  /** Tóm tắt một dòng của input (đường dẫn, lệnh, mẫu tìm…). */
  target: string;
  input: unknown;
  status: ToolStatus;
  resultSummary: string | null;
  blocked: { rule: string; reason: string } | null;
}

/** Mở một lượt agent; `stepRunId` để tab Hội thoại gắn dòng Memory của step run (F03 R14). */
export interface TurnRow {
  kind: 'turn';
  key: string;
  agent: AgentChoice;
  turn: number;
  stepRunId: string;
  /** Token đầu vào các lần gọi model của lượt và phần đọc từ cache (AC-06-24); vắng = provider không báo theo từng lần gọi (Codex). */
  usage?: Pick<Usage4, 'input' | 'cacheRead'>;
  /** Lượt chạy không bị giới hạn đọc nhờ `allowUnscopedProviders` (AC-06-18) → nhãn cảnh báo. */
  unscoped?: true;
  /** Đính kèm của các tin trước mà phiên mới của hãng chưa thấy (F18 R16). */
  unseen?: readonly AttachmentRef[];
}

export type TranscriptRow =
  /** `unsent`: tin vừa gửi, mục thật của engine chưa tới (F04 R4b). */
  | { kind: 'user'; key: string; text: string; attachments?: readonly AttachmentRef[]; unsent?: true }
  | TurnRow
  /** `hideFences`: tên các khối mã đã hiện ở dòng `block` ngay sau, nên bỏ khỏi chữ; cách nhau bằng dấu cách. */
  | { kind: 'text'; key: string; text: string; hideFences?: string }
  /** Phần hiển thị của một khối trong câu trả lời (`reply-blocks.ts`). */
  | { kind: 'block'; key: string; view: ReactNode }
  | ToolRow
  | { kind: 'compacted'; key: string; from: number; to?: number }
  /** `availableAt`: lúc dùng lại được khi hết hạn mức (epoch ms). */
  /** `provider`: hãng của lượt bị lỗi; vắng = dòng mở lượt nằm ở trang cũ chưa tải. */
  | { kind: 'error'; key: string; code: AgentErrorCode; availableAt?: number; provider?: string }
  /** Lượt dừng theo ý người dùng hoặc engine (`aborted`): không phải lỗi. */
  | { kind: 'stopped'; key: string }
  /** Chữ dở của khối bị ngắt (F03 R4c, `partial.ts`): chỉ ở state của màn, không phải mục transcript. */
  | { kind: 'interrupted'; key: string; text: string };

/** Độ dài tối đa của tóm tắt input tool trên dòng thu gọn. */
export const TOOL_TARGET_MAX = 120;

/** Trường input mang "đối tượng" của tool, theo thứ tự ưu tiên (Claude Code + Codex). */
const TARGET_FIELDS = ['file_path', 'path', 'notebook_path', 'command', 'pattern', 'url', 'query', 'description'] as const;

function oneLine(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > TOOL_TARGET_MAX ? `${flat.slice(0, TOOL_TARGET_MAX - 1)}…` : flat;
}

/** `Edit src/a.ts`, `Bash npm test`: phần sau tên tool trên dòng thu gọn (F03 R4). */
export function toolTarget(input: unknown): string {
  if (typeof input === 'string') return oneLine(input);
  if (typeof input !== 'object' || input === null) return '';
  const rec = input as Record<string, unknown>;
  for (const f of TARGET_FIELDS) {
    const v = rec[f];
    if (typeof v === 'string' && v.trim() !== '') return oneLine(v);
  }
  const firstString = Object.values(rec).find((v): v is string => typeof v === 'string' && v.trim() !== '');
  return firstString === undefined ? '' : oneLine(firstString);
}

const providerOf = (turn: TurnRow | undefined) => (turn ? { provider: turn.agent.provider } : {});

/**
 * Dòng hiển thị từ danh sách mục (theo thứ tự thời gian). Kết quả / chặn của tool gắn vào dòng tool_call cùng `id`;
 * không có tool_call tương ứng (nằm ở trang cũ chưa tải) → dòng tool riêng để không mất thông tin.
 */
export function buildRows(entries: readonly TranscriptEntry[]): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  const tools = new Map<string, ToolRow>();
  /** Lượt theo step run: các reviewer chạy cùng lúc xen mục của nhau. */
  const turns = new Map<string, TurnRow>();
  const toolRow = (key: string, callId: string, name: string, input: unknown): ToolRow => {
    const row: ToolRow = { kind: 'tool', key, callId, name, target: toolTarget(input), input, status: 'pending', resultSummary: null, blocked: null };
    tools.set(callId, row);
    rows.push(row);
    return row;
  };
  for (const e of entries) {
    const it = e.item;
    const turnOf = `${e.stepRunId}:${e.turn}`;
    switch (it.type) {
      case 'user':
        rows.push({ kind: 'user', key: e.id, text: it.text, ...(it.attachments && { attachments: it.attachments }) });
        break;
      case 'turn': {
        const row: TurnRow = { kind: 'turn', key: e.id, agent: it.agent, turn: e.turn, stepRunId: e.stepRunId, ...(it.unscoped ? { unscoped: true } : {}), ...(it.unseen && { unseen: it.unseen }) };
        turns.set(turnOf, row);
        rows.push(row);
        break;
      }
      case 'text':
        if (it.text.trim() !== '') rows.push({ kind: 'text', key: e.id, text: it.text });
        break;
      case 'tool_call':
        toolRow(e.id, it.id, it.name, it.input);
        break;
      case 'tool_result': {
        const row = tools.get(it.id) ?? toolRow(e.id, it.id, '', undefined);
        row.resultSummary = it.summary;
        if (row.status !== 'blocked') row.status = it.ok ? 'ok' : 'failed';
        break;
      }
      case 'tool_blocked': {
        const row = tools.get(it.id) ?? toolRow(e.id, it.id, it.name, undefined);
        if (row.name === '') row.name = it.name;
        row.status = 'blocked';
        row.blocked = { rule: it.rule, reason: it.reason };
        break;
      }
      case 'compacted':
        rows.push({ kind: 'compacted', key: e.id, from: it.preTokens, ...(it.postTokens !== undefined && { to: it.postTokens }) });
        break;
      case 'error':
        rows.push(it.code === 'aborted' ? { kind: 'stopped', key: e.id } : { kind: 'error', key: e.id, code: it.code, ...(it.availableAt === undefined ? {} : { availableAt: it.availableAt }), ...providerOf(turns.get(turnOf)) });
        break;
      case 'usage': {
        // `session_total` là số cộng dồn của cả phiên, không phải của lượt.
        const row = turns.get(turnOf);
        if (row && it.scope === 'call') row.usage = { input: (row.usage?.input ?? 0) + it.input, cacheRead: (row.usage?.cacheRead ?? 0) + it.cacheRead };
        break;
      }
      // `done` trùng text cuối nên không có dòng riêng.
      default:
        break;
    }
  }
  return rows;
}

/** Ghép trang cũ hơn vào đầu, bỏ mục trùng `id` (trang và push có thể chồng nhau). */
export function prependEntries(current: readonly TranscriptEntry[], older: readonly TranscriptEntry[]): TranscriptEntry[] {
  const seen = new Set(current.map((e) => e.id));
  return [...older.filter((e) => !seen.has(e.id)), ...current];
}

/** Ghép mục mới (push) vào cuối, bỏ mục trùng `id`. */
export function appendEntries(current: readonly TranscriptEntry[], newer: readonly TranscriptEntry[]): TranscriptEntry[] {
  const seen = new Set(current.map((e) => e.id));
  const add = newer.filter((e) => {
    if (seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
  return add.length === 0 ? (current as TranscriptEntry[]) : [...current, ...add];
}

/** JSON đẹp của input tool khi bung, cắt ở `max` ký tự để transcript lớn không vỡ bố cục. */
export function formatToolInput(input: unknown, max = 20_000): string {
  let s: string;
  try {
    s = typeof input === 'string' ? input : (JSON.stringify(input, null, 2) ?? '');
  } catch {
    s = String(input);
  }
  return s.length > max ? `${s.slice(0, max)}\n…` : s;
}
