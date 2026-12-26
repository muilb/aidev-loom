// Quyết định Jev trên màn session (F03 R11, AC-03-09): giá trị lấy nguyên từ bản ghi `decisions`, UI chỉ định dạng số.
import { DecisionPointSchema, round2, type DecisionListItem, type DecisionPoint, type DomainEventType, type DomainEventView, type Id } from '@aidev/contracts';

export const DECISION_EVENTS: ReadonlySet<DomainEventType> = new Set(['decision_made', 'decision_escalated']);

/** Dải bước: hai chữ số như `triage → feature 0.86`, làm tròn đúng cách engine làm trước khi so ngưỡng (F14 R4). */
export const shortProbability = (p: number): string => round2(p).toFixed(2);

/** Thẻ: đủ chữ số của bản ghi, chỉ bỏ sai số của số thực (`1 − 0.9` = 0.1, không phải 0.09999999999999998). */
export const fullProbability = (p: number): string => String(Number(p.toFixed(6)));

export interface DecisionRef {
  sessionId: Id;
  decisionId: Id;
  point: DecisionPoint;
}

/** Event `decision_made` / `decision_escalated` → bản ghi nó nói tới; payload lạ → null (hàng chỉ có tóm tắt + JSON). */
export function decisionRef(e: Pick<DomainEventView, 'type' | 'sessionId' | 'payload'>): DecisionRef | null {
  if (!DECISION_EVENTS.has(e.type) || e.sessionId === null || typeof e.payload !== 'object' || e.payload === null) return null;
  const { decisionId, point } = e.payload as Record<string, unknown>;
  const known = DecisionPointSchema.safeParse(point);
  return known.success && typeof decisionId === 'string' && decisionId !== '' ? { sessionId: e.sessionId, decisionId, point: known.data } : null;
}

export interface OptionRow {
  label: string;
  /** Mô tả của phương án / mức trong câu hỏi đã gửi; null khi không có. */
  description: string | null;
  /** Nguyên giá trị `probabilities` của bản ghi; null khi bản ghi không có xác suất cho nhãn này. */
  probability: number | null;
}

/** Nhãn của câu hỏi đã gửi theo thứ tự gửi: `choice` = phương án (đã có `other`), `noul` = yes / no, `score` = chỉ số mức. */
function questionOptions(q: NonNullable<DecisionListItem['question']>): [string, string | null][] {
  if (q.type === 'choice') return Object.entries(q.criteria);
  if (q.type === 'noul') return [['yes', q.criteria?.true ?? null], ['no', q.criteria?.false ?? null]];
  return q.criteria.map((c, i) => [String(i), c]);
}

/**
 * Hàng của thanh xác suất (F14 §5): mọi phương án của câu hỏi và mọi nhãn có trong `probabilities`, xác suất cao trước,
 * nhãn không có xác suất ở cuối theo thứ tự gửi. Không có `probabilities` (người chọn, lỗi) → không có hàng nào.
 */
export function optionRows(d: Pick<DecisionListItem, 'question' | 'probabilities'>): OptionRow[] {
  const probs = d.probabilities;
  if (!probs) return [];
  // `hasOwn`: nhãn trùng tên thuộc tính của Object (`constructor`, …) không được lấy nhầm từ prototype.
  const probOf = (label: string): number | null => (Object.hasOwn(probs, label) ? (probs[label] ?? null) : null);
  const rows = new Map<string, OptionRow>();
  const asked = d.question ? questionOptions(d.question) : [];
  for (const [label, description] of asked) rows.set(label, { label, description, probability: probOf(label) });
  for (const [label, p] of Object.entries(probs)) {
    if (!rows.has(label)) rows.set(label, { label, description: null, probability: p });
  }
  return [...rows.values()].sort((a, b) => (b.probability ?? -1) - (a.probability ?? -1));
}
