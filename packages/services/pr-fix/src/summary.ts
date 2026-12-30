// "Sao chép tóm tắt" của một lần sửa theo góp ý (F10 R16; T-10-39): câu trả lời cuối của agent và commit đã đẩy.
import { type Db, GitPrOutputSchema, PR_FIX_ANSWER_MAX, type PrFixSummary, redactSecrets } from '@aidev/contracts';
import { requireSessionRow } from '@aidev/kernel';
import { type FeedbackPort, savedJson } from './ports.ts';

/** Bước review cũng có `finalText` nhưng kèm `structured`: đó là nhận xét, không phải lời kể của lần sửa. */
const LAST_ANSWER = `SELECT json_extract(output_json, '$.finalText') AS answer FROM step_runs
  WHERE session_id = ? AND state = 'passed' AND trim(coalesce(json_extract(output_json, '$.finalText'), '')) <> '' AND json_extract(output_json, '$.structured') IS NULL
  ORDER BY id DESC LIMIT 1`;

export function fixSummary(db: Db, feedback: Pick<FeedbackPort, 'isFix'>, sessionId: string): PrFixSummary | null {
  const session = requireSessionRow(db, sessionId);
  if (session.state !== 'succeeded' || !feedback.isFix(sessionId)) return null;
  const answer = db.prepare(LAST_ANSWER).get<{ answer: string }>(sessionId)?.answer;
  if (answer === undefined) return null;
  const pr = GitPrOutputSchema.safeParse(savedJson(session.prOutputJson)).data;
  const text = redactSecrets(answer).trim();
  return { answer: text.slice(-PR_FIX_ANSWER_MAX), cut: text.length > PR_FIX_ANSWER_MAX, commit: pr && pr.kind !== 'local' ? pr.pushedSha : null };
}
