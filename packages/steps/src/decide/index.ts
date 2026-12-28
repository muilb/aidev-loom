// Step type `decide` (F14 R16, R17, §4.5; T-14-08): hỏi một câu qua `ctx.decide` (ngưỡng, memo, bản ghi ở `service-decisions`)
// rồi trả nhãn cho `when: steps.<id>.output.label` (02 §3.6). `on_uncertain: human` → thẻ `decision` ở "Cần bạn": xác suất Jev chỉ
// là gợi ý, không chọn sẵn. Người trả lời thì lõi đặt output, bước không chạy lại; dòng `decisions` của người do `service-review`
// ghi (INV-16), bước không ghi.
import {
  type Answer, decideLabels, type DecideOutput, type DecideQuestion, decideRule, type DecideWith, decisionInputSpec,
  type DecisionOutcome, type Question, RenderedDecideWithSchema,
} from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';

/** Câu hỏi tác giả viết → dạng gửi provider; `other` thêm ở `service-decisions` theo `rule.labels`. */
function questionOf(q: DecideQuestion): Question {
  const { type, instructions } = q;
  if (type === 'choice') return { type, instructions, criteria: q.options };
  if (type === 'score') return { type, instructions, criteria: q.levels };
  return { type, instructions, ...(q.criteria ? { criteria: q.criteria } : {}) };
}

const probabilitiesOf = (a: Answer): Record<string, number> => (a.type === 'noul' ? { yes: a.p, no: 1 - a.p } : a.probabilities);

/** Output R16. Không có câu trả lời Jev (nhãn mặc định khi tắt / lỗi / shadow) → không có xác suất. */
function outputOf(o: Extract<DecisionOutcome, { kind: 'decided' }>): DecideOutput {
  const { label, source, decisionId, answer } = o;
  const probabilities = answer ? probabilitiesOf(answer) : {};
  return {
    label, probability: probabilities[label] ?? null, probabilities,
    ...(answer && answer.type !== 'noul' ? { confidence: answer.confidence } : {}), ...(answer?.type === 'score' ? { score: answer.score } : {}),
    source, decisionId,
  };
}

const interrupted = (): StepResult<never> => ({ status: 'failed', reason: 'interrupted', findings: [], message: 'Bước decide bị huỷ' });

export async function runDecideStep(ctx: StepContext<DecideWith>): Promise<StepResult<DecideOutput>> {
  const c = ctx.config;
  const point = `step:${ctx.step.id}` as const;
  if (ctx.signal.aborted) return interrupted();
  let o: DecisionOutcome;
  try {
    // State là template đã render, có thể chứa output agent → khung dữ liệu không tin cậy (E9).
    o = await ctx.decide.ask({
      point, state: [{ title: 'State', text: c.state, untrusted: true }], question: questionOf(c.question), rule: decideRule(c), onUncertain: c.on_uncertain,
    }, ctx.signal);
  } catch (err) {
    if (ctx.signal.aborted) return interrupted();
    throw err;
  }
  if (o.kind === 'decided') return { status: 'passed', output: outputOf(o) };
  if (o.kind === 'failed') return { status: 'failed', reason: o.reason, findings: [], message: `Không quyết định được (${o.cause})` };
  // Shadow: `hints` không có → thẻ không hiện xác suất (R22, Owner chốt 2026-12-21).
  const options = decideLabels(c.question).map((label) => ({ label, probability: o.hints?.[label] ?? null }));
  return ctx.human.requestInput({
    kind: 'decision', question: c.question.instructions, schema: decisionInputSpec({ options }), payload: { decisionId: o.pendingId, point, options },
  });
}

export const decideStep: StepType<DecideWith, DecideOutput> = {
  id: 'decide',
  // Lõi gọi sau khi render; giới hạn độ dài template đã kiểm lúc nạp workflow (T-14-17).
  parseConfig: (raw) => RenderedDecideWithSchema.parse(raw),
  // Resume chạy lại bước: memo trả đúng quyết định cũ, không hỏi lại Jev (R18). Không ghi workspace.
  defaults: { timeoutMin: 5, resumable: true, writes: false },
  run: runDecideStep,
};
