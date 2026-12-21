// Output của bước `decide` khi người trả lời thẻ `decision` (F14 R16, T-14-08). Lõi đặt output của bước = giá trị form
// (`{choice}`), còn `when` đọc `steps.<id>.output.label`: bọc `ReviewPort.outcome` để giá trị đó đúng dạng `DecideOutput`.
import { ApprovalPayloadSchema, type DecideOutput, DecideOutputSchema, type Db } from '@aidev/contracts';
import type { ReviewPort } from '@aidev/kernel';

// Dòng `source: human` ghi cùng transaction với câu trả lời (INV-16), cùng step run với thẻ.
const HUMAN_SQL = `SELECT a.payload_json AS payload, d.id AS decisionId, d.label FROM approvals a
  JOIN decisions d ON d.step_run_id = a.step_run_id AND d.source = 'human'
  WHERE a.id = ? AND a.kind = 'decision' ORDER BY d.id DESC LIMIT 1`;

export function withDecideOutput(port: ReviewPort, db: Db): ReviewPort {
  return {
    ...port,
    outcome(approvalId) {
      const out = port.outcome(approvalId);
      const r = out?.decision === 'submit' ? db.prepare(HUMAN_SQL).get<{ payload: string; decisionId: string; label: string }>(approvalId) : undefined;
      if (!r) return out;
      const card = ApprovalPayloadSchema.parse(JSON.parse(r.payload));
      // Xác suất đúng như thẻ đã hiện (shadow: không có).
      const shown = card.kind === 'decision' ? card.options.filter((o) => o.probability !== null) : [];
      const probabilities = Object.fromEntries(shown.map((o) => [o.label, o.probability ?? 0]));
      const values: DecideOutput = DecideOutputSchema.parse({
        label: r.label, probability: probabilities[r.label] ?? null, probabilities, source: 'human', decisionId: r.decisionId,
      });
      return { decision: 'submit', values };
    },
  };
}
