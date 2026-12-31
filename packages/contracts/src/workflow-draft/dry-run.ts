// Chạy thử bản nháp của AI (F05 R12, AC-05-35): giá trị mẫu cho tham số bắt buộc và các kịch bản phải chạy. Đầu vào là kết quả `workflow.validate`.
import type { DryRunScenario, WorkflowValidateOutput } from '../api/workflow-edit.ts';
import type { ParamDecl, Params, ParamValue } from '../workflow.ts';

const SAMPLE = 'sample';

/** Giá trị mẫu; `undefined` = tham số chữ có `pattern`, app không đoán. */
function sampleOf(d: ParamDecl): ParamValue | undefined {
  switch (d.type) {
    case 'string': return d.pattern === undefined ? SAMPLE : undefined;
    case 'integer': return 1;
    case 'boolean': return false;
    case 'enum': return d.values[0];
    case 'list': return [SAMPLE];
  }
}

/**
 * Tham số bắt buộc không có mặc định thì cần giá trị: `params` là phần app tự điền cộng phần người dùng đã nhập (`typed`), `ask` là những tham
 * số phải hỏi. Còn `ask` thì chưa chạy thử được, và đó không phải lỗi của bản nháp. Tham số khác để engine tự lấy mặc định.
 */
export function dryRunParams(decls: WorkflowValidateOutput['params'], typed: Params = {}): { params: Params; ask: string[] } {
  const params: Params = {};
  const ask: string[] = [];
  for (const [name, d] of Object.entries(decls ?? {})) {
    const own = Object.hasOwn(typed, name) ? typed[name] : undefined;
    const value = own !== undefined && own !== '' ? own : d.required === true && d.default === undefined ? sampleOf(d) : undefined;
    if (value !== undefined) params[name] = value;
    else if (d.required === true && d.default === undefined) ask.push(name);
  }
  return { params, ask };
}

/** Mọi bước đều đạt, rồi lần lượt từng bước có `on_fail` trượt một lần. */
export function dryRunScenarios(steps: NonNullable<WorkflowValidateOutput['steps']>, params: Params): DryRunScenario[] {
  const failing = steps.filter((s) => !s.auto && !s.skipped && s.onFail !== 'stop');
  return [{ params, fail: {}, labels: {} }, ...failing.map((s) => ({ params, fail: { [s.id]: 1 }, labels: {} }))];
}
