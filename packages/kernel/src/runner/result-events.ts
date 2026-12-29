// Event `check_result` / `policy_result` (F13 R1; T-13-24): kết quả của bước `check` và `policy`, ghi cùng transaction với kết quả
// bước, ngay trước `step_finished`. Chỉ số liệu: output của lệnh, finding, đường dẫn và chi tiết vi phạm ở lại `output_json`.
import { CheckStepOutputSchema, PolicyStepOutputSchema, type PolicyStepOutput } from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import type { StepRunRow } from './step-runs.ts';

type Policy = Pick<PolicyStepOutput, 'checkedSha' | 'violations'>;

/** Bước `policy` vừa kiểm xong diff: không vi phạm (bước qua), hoặc có vi phạm (gọi lúc bước bắt đầu chờ người, F08 R10). */
export function emitPolicyResult(emit: Emit, sr: StepRunRow, p: Policy): void {
  const rules = [...new Set(p.violations.map((v) => v.rule))];
  emit({
    type: 'policy_result', actor: 'check', sessionId: sr.sessionId,
    payload: {
      stepRunId: sr.id, stepId: sr.stepId, checkedSha: p.checkedSha,
      status: rules.length > 0 ? 'violations' : 'passed', violations: p.violations.length, rules,
    },
  });
}

/** Kết quả bước `uses` (đã xong) → event của nó. Không phải `check` / `policy`, hoặc không có gì đã chạy → không ghi. */
export function emitStepResult(emit: Emit, uses: string, sr: StepRunRow, status: 'passed' | 'failed', output: unknown): void {
  if (uses === 'check') {
    const o = CheckStepOutputSchema.safeParse(output).data;
    if (!o || o.results.length === 0) return;
    const results = o.results.map((r) => ({
      name: r.name, status: r.status, exitCode: r.exitCode, durationMs: r.durationMs, ...(r.reason ? { reason: r.reason } : {}),
      cached: r.cached, flaky: r.flaky, findings: r.findings.length,
    }));
    emit({ type: 'check_result', actor: 'check', sessionId: sr.sessionId, payload: { stepRunId: sr.id, stepId: sr.stepId, checkedSha: o.checkedSha, status, results } });
  } else if (uses === 'policy') {
    // Có vi phạm → đã ghi lúc bước bắt đầu chờ người; override chỉ thêm `policy_override`.
    const o = PolicyStepOutputSchema.safeParse(output).data;
    if (o && o.violations.length === 0) emitPolicyResult(emit, sr, o);
  }
}
