// Người trả lời thẻ "Cần bạn" loại `decision` (F14 R7, F09 R11, T-14-06): dựng bản ghi `source: human` từ bản ghi leo thang và
// giao `DecisionLedger.stage`. `service-review` gọi trong transaction `input.submit`, nên dòng `decisions` + event cùng
// transaction với `waiting → queued` (INV-16).
import type { DecisionGateway, DecisionRecord } from '@aidev/contracts';
import { type DecisionLedger, newId } from '@aidev/kernel';
import { labelsOf } from './question.ts';

/** Phần của bản ghi leo thang mà câu trả lời của người dùng lại. */
export type EscalatedDecision = Pick<DecisionRecord,
  'sessionId' | 'stepRunId' | 'point' | 'questionKey' | 'questionHash' | 'question' | 'stateHash' | 'truncated' | 'optionSeed' | 'subject' | 'label'>;

export interface HumanRecorderPorts {
  now(): number;
  ledger: DecisionLedger;
  escalated?(decisionId: string): EscalatedDecision | null;
}

/**
 * `recordHuman` không gắn step run (`ReviewDeps.decisions` nhận thẳng); có `at` → chỉ nhận bản ghi leo thang của step run đó.
 * Bản ghi của người không có câu trả lời, xác suất, ngưỡng hay model: gợi ý của Jev nằm ở bản ghi leo thang (cùng step run,
 * `questionHash`, `stateHash`). Mọi lỗi đều ném → `input.submit` rollback, thẻ vẫn chờ.
 */
export function humanRecorder(ports: HumanRecorderPorts, at?: { sessionId: string; stepRunId: string }): Pick<DecisionGateway, 'recordHuman'> {
  return {
    recordHuman(pendingId, label) {
      const e = ports.escalated?.(pendingId);
      // Không nhãn ⇔ chưa ai quyết (lõi buộc dòng không nhãn phải có `cause`).
      if (!e || e.label !== null) throw new Error(`service-decisions: ${pendingId} không phải quyết định đang chờ người`);
      if (at && (e.sessionId !== at.sessionId || e.stepRunId !== at.stepRunId)) throw new Error(`service-decisions: ${pendingId} thuộc step run khác`);
      if (!labelsOf(e.question).includes(label)) throw new Error(`service-decisions: nhãn ngoài phương án của ${pendingId}`);
      const id = newId(ports.now());
      ports.ledger.stage({
        ...e, id, label, source: 'human', cause: null, answer: null, probability: null, confidence: null, threshold: null,
        provider: null, profile: null, model: null, statePath: null, error: null, latencyMs: null, usage: null, createdAt: ports.now(),
      });
      return id;
    },
  };
}
