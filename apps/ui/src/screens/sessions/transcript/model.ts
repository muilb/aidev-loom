// Mô hình hiển thị transcript (F03 R4): gộp các mục `TranscriptEntry` của engine thành dòng hiển thị.
// Thuần (không React) để test và dùng lại cho khung chat (F04, T-04-20). UI không tự tính lại dữ liệu engine:
// chỉ ghép cặp tool_call ↔ tool_result / tool_blocked theo `id` và ẩn mục không hiển thị (`usage`, `done`).
import type { AgentChoice, AgentErrorCode, DraftBlockRead, TranscriptEntry } from '@aidev/contracts';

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
  /** Lượt chạy không bị giới hạn đọc nhờ `allowUnscopedProviders` (AC-06-18) → nhãn cảnh báo. */
  unscoped?: true;
}

/** Khối thẻ nháp của một lượt "Soạn thẻ" (F04 R11); chỉ khối mới nhất (`latest`) tạo được thẻ. */
export interface CardsRow {
  kind: 'cards';
  key: string;
  stepRunId: string;
  turn: number;
  read: Exclude<DraftBlockRead, { state: 'none' }>;
  latest: boolean;
}

export type TranscriptRow =
  /** `unsent`: tin vừa gửi, mục thật của engine chưa tới (F04 R4b). */
  | { kind: 'user'; key: string; text: string; unsent?: true }
  | TurnRow
  /** `cards`: chữ có khối thẻ nháp đã hiện ở dòng `cards` ngay sau, nên không hiện lại. */
  | { kind: 'text'; key: string; text: string; cards?: true }
  | CardsRow
  | ToolRow
  | { kind: 'compacted'; key: string }
  | { kind: 'error'; key: string; code: AgentErrorCode }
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

/**
 * Dòng hiển thị từ danh sách mục (theo thứ tự thời gian). Kết quả / chặn của tool gắn vào dòng tool_call cùng `id`;
 * không có tool_call tương ứng (nằm ở trang cũ chưa tải) → dòng tool riêng để không mất thông tin.
 */
export function buildRows(entries: readonly TranscriptEntry[]): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  const tools = new Map<string, ToolRow>();
  const toolRow = (key: string, callId: string, name: string, input: unknown): ToolRow => {
    const row: ToolRow = { kind: 'tool', key, callId, name, target: toolTarget(input), input, status: 'pending', resultSummary: null, blocked: null };
    tools.set(callId, row);
    rows.push(row);
    return row;
  };
  for (const e of entries) {
    const it = e.item;
    switch (it.type) {
      case 'user':
        rows.push({ kind: 'user', key: e.id, text: it.text });
        break;
      case 'turn':
        rows.push({ kind: 'turn', key: e.id, agent: it.agent, turn: e.turn, stepRunId: e.stepRunId, ...(it.unscoped ? { unscoped: true } : {}) });
        break;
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
        rows.push({ kind: 'compacted', key: e.id });
        break;
      case 'error':
        rows.push(it.code === 'aborted' ? { kind: 'stopped', key: e.id } : { kind: 'error', key: e.id, code: it.code });
        break;
      // `usage` (số liệu budget, hiện ở header) và `done` (trùng text cuối) không có dòng riêng.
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
