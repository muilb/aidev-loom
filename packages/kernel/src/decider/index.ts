// kernel/decider — phần quyết định cần nằm trong lõi (F14, T-14-15; ADR-014 §2, phương án C): registry decision provider,
// cổng `ctx.decide` khi chưa nối, và `DecisionLedger` ghi dòng `decisions` + event trong ĐÚNG transaction kết quả bước hoặc
// `applyHuman` (INV-16). Điều phối 02 §5b ở `@aidev/service-decisions`; dịch vụ đó không ghi store.
import { DecisionRecordSchema, type DecisionGateway, type DecisionProvider, type DecisionRecord, redactSecrets } from '@aidev/contracts';
import { addDecisionUsage, reserveDecision } from '../budget/index.ts';
import type { Emit } from '@aidev/event-log';
import type { KernelServices } from '../services.ts';
import { newId } from '../session/ids.ts';

/** Registry thứ hai (02 §5b), tách khỏi registry agent provider. */
export interface DecisionProviderRegistry {
  /** Ném lỗi nếu trùng id. */
  register(provider: DecisionProvider): void;
  get(id: string): DecisionProvider | undefined;
}

export function createDecisionProviderRegistry(): DecisionProviderRegistry {
  const providers = new Map<string, DecisionProvider>();
  return {
    register(provider) {
      const { id } = provider.manifest;
      if (providers.has(id)) throw new Error(`decision provider ${id} đã đăng ký`);
      providers.set(id, provider);
    },
    get: (id) => providers.get(id),
  };
}

/**
 * `ctx.decide` khi `KernelRuntime.decide` chưa nối: luôn `escalate_human` cause `disabled`, không gọi mạng. Không trả
 * `decided` / `failed` vì hai dạng đó hứa có bản ghi (`decisionId`), mà chỉ `service-decisions` dựng được bản ghi.
 */
export function disabledDecisionGateway(now: () => number): DecisionGateway {
  return {
    ask: () => Promise.resolve({ kind: 'escalate_human', cause: 'disabled', pendingId: newId(now()) }),
    recordHuman: () => {
      throw new Error('kernel: chưa nối DecisionGateway, không ghi được quyết định của người');
    },
  };
}

/** Port lõi cấp cho `service-decisions`; dịch vụ dựng bản ghi, lõi ghi. */
export interface DecisionLedger {
  /**
   * Gom bản ghi vào bộ đệm của step run `rec.stepRunId`. Gọi được trong `run()` của bước (chưa có transaction) và trong
   * phần ghi của `applyHuman`. Step run không đang chạy, bản ghi sai schema hay trùng id → ném (lỗi lập trình).
   */
  stage(rec: DecisionRecord): void;
  /** Trừ một lần gọi ngay trước khi gọi provider, sau khi memo trượt; hết `budget.decisions.calls` → `exhausted`, không trừ (R19). */
  reserve(sessionId: string): 'ok' | 'exhausted';
}

type Buffer = { sessionId: string; records: DecisionRecord[] };
// Bộ đệm đang mở theo step run. Không lưu DB: bước không ra kết quả (huỷ, tắt engine) thì không có gì ghi.
const buffers = new WeakMap<KernelServices, Map<string, Buffer>>();

function buffersOf(services: KernelServices): Map<string, Buffer> {
  let m = buffers.get(services);
  if (!m) buffers.set(services, (m = new Map()));
  return m;
}

export function decisionLedger(services: KernelServices): DecisionLedger {
  return {
    stage(input) {
      const rec = DecisionRecordSchema.parse(input);
      const buf = rec.stepRunId === null ? undefined : buffersOf(services).get(rec.stepRunId);
      if (!buf || buf.sessionId !== rec.sessionId) throw new Error(`kernel: stage quyết định ${rec.id} ngoài step run đang chạy`);
      if (buf.records.some((r) => r.id === rec.id)) throw new Error(`kernel: quyết định ${rec.id} đã stage`);
      if (rec.cause === null && rec.label === null) throw new Error(`kernel: quyết định ${rec.id} không có nhãn lẫn cause`);
      buf.records.push(rec);
      // Token đã tiêu thật, kể cả khi bước không ra kết quả. Memo / người trả lời không gọi provider.
      if (rec.usage && rec.source !== 'memo' && rec.source !== 'human') addDecisionUsage(services, rec.sessionId, rec.usage);
    },
    reserve: (sessionId) => reserveDecision(services, sessionId),
  };
}

/**
 * Mở bộ đệm cho step run; trả hàm đóng, hàm này trả bản ghi đã gom (gọi `stage` sau khi đóng là lỗi). Runner mở quanh
 * `run()`, `applyHuman` mở quanh phần ghi. Đang có bộ đệm khác (bỏ qua finding giữa lượt của bước) → đóng xong trả lại nó.
 */
export function openDecisions(services: KernelServices, sr: { id: string; sessionId: string }): () => readonly DecisionRecord[] {
  const m = buffersOf(services);
  const outer = m.get(sr.id);
  const records: DecisionRecord[] = [];
  m.set(sr.id, { sessionId: sr.sessionId, records });
  return () => {
    if (outer) m.set(sr.id, outer);
    else m.delete(sr.id);
    return records;
  };
}

const INSERT_SQL = `INSERT INTO decisions (id, session_id, step_run_id, point, question_key, question_hash, question_json, state_hash,
  state_path, truncated, provider, profile, model, option_seed, answer_json, label, probability, confidence, threshold, source,
  error_code, latency_ms, input_tokens, output_tokens, subject_type, subject_id, created_at,
  error_status, error_request_id, error_message, cause)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Ghi trong transaction đang mở: mỗi bản ghi một dòng + đúng một event (có `cause` → `decision_escalated`, AC-13-08). */
export function writeDecisions(services: KernelServices, emit: Emit, records: readonly DecisionRecord[]): void {
  for (const r of records) {
    services.db.prepare(INSERT_SQL).run(
      r.id, r.sessionId, r.stepRunId, r.point, r.questionKey, r.questionHash, JSON.stringify(r.question), r.stateHash,
      r.statePath, r.truncated ? 1 : 0, r.provider, r.profile, r.model, r.optionSeed, r.answer && JSON.stringify(r.answer), r.label,
      r.probability, r.confidence, r.threshold, r.source, r.error?.code ?? null, r.latencyMs, r.usage?.inputTokens ?? null,
      r.usage?.outputTokens ?? null, r.subject?.type ?? null, r.subject?.id ?? null, r.createdAt,
      r.error?.status ?? null, r.error?.requestId ?? null, r.error?.message ?? null, r.cause,
    );
    const at = { actor: r.source === 'human' ? 'user' : 'system', sessionId: r.sessionId } as const;
    const { id: decisionId, point, label, probability, threshold, source, model } = r;
    if (r.cause !== null) emit({ ...at, type: 'decision_escalated', payload: { decisionId, point, cause: r.cause } });
    else emit({ ...at, type: 'decision_made', payload: { decisionId, point, label: redactSecrets(label ?? ''), probability, threshold, source, model } });
  }
}

/**
 * Ghi lần hỏi không có session trong transaction đang mở: một dòng + một event, như `writeDecisions` (INV-16, F14 R12). Chỉ nhận điểm
 * `workflow.route`, không bước, không file state; khác đi là lỗi lập trình → ném.
 */
export function writeSessionlessDecision(services: KernelServices, emit: Emit, input: DecisionRecord): void {
  const rec = DecisionRecordSchema.parse(input);
  if (rec.point !== 'workflow.route' || rec.sessionId !== null || rec.stepRunId !== null || rec.statePath !== null) throw new Error(`kernel: quyết định ${rec.id} phải thuộc một bước`);
  if (rec.cause === null && rec.label === null) throw new Error(`kernel: quyết định ${rec.id} không có nhãn lẫn cause`);
  writeDecisions(services, emit, [rec]);
}
