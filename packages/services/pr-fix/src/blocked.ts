// Vì sao session sửa không đẩy tiếp được vào PR cũ (F10 R8b, AC-10-30; T-10-54). Đọc từ dữ liệu đã lưu nên mở lại app vẫn còn; chạy tiếp
// (kể cả "Mở PR mới") thì session không còn `failed` nên không còn gì để hiện.
import { type Db, GitPrBlockedOutputSchema, type PrPushBlocked, WorkspacePinSchema } from '@aidev/contracts';
import { requireSessionRow } from '@aidev/kernel';
import { savedJson } from './ports.ts';

const LAST_RUN = "SELECT CASE WHEN state = 'failed' THEN output_json END AS out FROM step_runs WHERE session_id = ? ORDER BY rowid DESC LIMIT 1";

export function pushBlocked(db: Db, sessionId: string): PrPushBlocked | null {
  const session = requireSessionRow(db, sessionId);
  if (session.state !== 'failed' || session.resumable !== 1) return null;
  const reason = GitPrBlockedOutputSchema.safeParse(savedJson(db.prepare(LAST_RUN).get<{ out: string | null }>(sessionId)?.out)).data?.pushBlocked;
  const prUrl = WorkspacePinSchema.safeParse(savedJson(session.workspacePinJson)).data?.continues?.prUrl;
  return reason === undefined || prUrl === undefined ? null : { prUrl, reason };
}
