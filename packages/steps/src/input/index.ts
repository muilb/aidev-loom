// Step type `input` (F09 R1, R3; 02 §4, §9; T-09-06): hỏi người một câu với form sinh từ `schema` → `waiting(input)`.
// `service-review` lưu payload `input` (câu hỏi + form) và kiểm giá trị gửi lên (`validateInputValues`); khi session
// chạy lại, lõi (`kernel/human`) đặt bước `passed` với `output` = giá trị đã kiểm → `{{steps.<id>.output.<trường>}}`.
import { type InputWith, InputWithSchema } from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';

export function runInputStep(ctx: StepContext<InputWith>): Promise<StepResult<never>> {
  if (ctx.signal.aborted) return Promise.resolve({ status: 'failed', reason: 'interrupted', findings: [], message: 'Bước input bị huỷ' });
  return Promise.resolve(ctx.human.requestInput({ question: ctx.config.question, schema: ctx.config.schema }));
}

export const inputStep: StepType<InputWith, never> = {
  id: 'input',
  parseConfig: (raw) => InputWithSchema.parse(raw),
  defaults: { timeoutMin: 5, resumable: true, writes: false },
  run: runInputStep,
};
