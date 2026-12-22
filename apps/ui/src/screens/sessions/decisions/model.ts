// Quyết định Jev trên màn session (F03 R11, AC-03-09): giá trị lấy nguyên từ bản ghi `decisions`, UI chỉ định dạng số.
import { DecisionPointSchema, round2, type DecisionPoint, type DomainEventType, type DomainEventView, type Id } from '@aidev/contracts';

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
