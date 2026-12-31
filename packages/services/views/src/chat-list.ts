// `chat.list` (F04 R8, AC-04-09): danh sách chat (session của workflow `chat`), mới cập nhật trước; tìm theo tiêu đề /
// tin nhắn đầu (`sessions.request`). Phân trang theo cursor `(updated_at, id)`, `limit` ≤ 100 (INV-11).
import { ApiFailure, apiError, type ApiParsedInput, type ChatListItem, type SessionState, splitDraftMessage, type WaitingFor } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

export const CHAT_WORKFLOW_ID = 'chat';
const FIRST_MESSAGE_CHARS = 200;
/**
 * Câu người dùng gõ trong tin đầu, để tìm: bỏ phần kèm do app viết (AC-04-16). Cùng dấu ngăn với `splitDraftMessage`; dấu người dùng dán lại đã
 * có thêm một dấu cách (`plainMessage`) nên không bị cắt.
 */
const TYPED_SQL = `CASE WHEN s.request GLOB '*<!-- aidev:*[0-9] -->' || char(10) || '*' THEN substr(s.request, 1, instr(s.request, '<!-- aidev:') - 1) ELSE s.request END`;

/** Dòng tóm tắt của mọi loại chat: câu người dùng gõ, không lấy phần kèm do app viết. */
const typedText = (request: string): string => splitDraftMessage(request)?.text ?? request;

interface Row {
  id: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
  state: SessionState;
  waitingFor: WaitingFor | null;
  request: string | null;
  archived: number;
  updatedAt: number;
}

function encodeCursor(updatedAt: number, id: string): string {
  return Buffer.from(JSON.stringify([updatedAt, id]), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): [number, string] {
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(v) && v.length === 2 && Number.isInteger(v[0]) && typeof v[1] === 'string') return [v[0] as number, v[1]];
  } catch {
    // rơi xuống lỗi bên dưới
  }
  throw new ApiFailure(apiError('invalid_input', 'cursor không hợp lệ', { fieldErrors: { cursor: 'invalid' } }));
}

/** Mẫu LIKE cho chuỗi người dùng: thoát `\`, `%`, `_`. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function listChats(services: KernelServices, input: ApiParsedInput<'chat.list'>): { items: ChatListItem[]; nextCursor: string | null } {
  const where = [`json_extract(w.workflow_json, '$.workflow.id') = ?`, 's.parent_id IS NULL'];
  const params: unknown[] = [CHAT_WORKFLOW_ID];
  const query = input.query?.trim();
  if (query) {
    where.push(`(s.title LIKE ? ESCAPE '\\' OR ${TYPED_SQL} LIKE ? ESCAPE '\\')`);
    params.push(likePattern(query), likePattern(query));
  }
  if (input.cursor) {
    const [updatedAt, id] = decodeCursor(input.cursor);
    where.push('(s.updated_at < ? OR (s.updated_at = ? AND s.id < ?))');
    params.push(updatedAt, updatedAt, id);
  }
  const rows = services.db
    .prepare(
      `SELECT s.id, s.title, s.project_id AS projectId, p.name AS projectName, s.state, s.waiting_for AS waitingFor,
              s.request, s.archived, s.updated_at AS updatedAt
         FROM sessions s
         JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot
         LEFT JOIN projects p ON p.id = s.project_id
        WHERE ${where.join(' AND ')}
        ORDER BY s.updated_at DESC, s.id DESC
        LIMIT ?`,
    )
    .all<Row>(...params, input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    items: page.map((r) => ({
      id: r.id,
      title: r.title,
      projectId: r.projectId,
      projectName: r.projectName,
      state: r.state,
      waitingFor: r.waitingFor,
      firstMessage: typedText(r.request ?? '').slice(0, FIRST_MESSAGE_CHARS),
      archived: r.archived === 1,
      updatedAt: r.updatedAt,
    })),
    nextCursor: rows.length > input.limit && last ? encodeCursor(last.updatedAt, last.id) : null,
  };
}
