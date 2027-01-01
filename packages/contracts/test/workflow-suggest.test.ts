// T-02-17: khuôn của `workflow.suggest` và cài đặt `suggestWorkflow` (F02 R10e, AC-02-24).
import { expect, it } from 'vitest';
import { applyProjectSettingsPatch, DEFAULT_PROJECT_SETTINGS, ENGINE_COMMANDS, ProjectSettingsV2Schema, ProjectUpdateInputSchema } from '../src/index.ts';

const { input, output } = ENGINE_COMMANDS['workflow.suggest'];
const PID = '01JF0000000000000000000P01';

it('output: có gợi ý hoặc lý do bỏ qua thì phải khớp với việc đã gửi hay chưa', () => {
  const suggestion = { workflowId: 'implement', probability: 0.9 };
  const ok = (o: object) => output.safeParse(o).success;
  expect([ok({ suggestion, sent: true }), ok({ suggestion: null, sent: true }), ok({ suggestion: null, sent: false, skipped: 'chat' }), ok({ suggestion: null, sent: false })]).toEqual([true, true, true, true]);
  expect([ok({ suggestion, sent: false }), ok({ suggestion: null, sent: true, skipped: 'chat' }), ok({ suggestion: null, sent: false, skipped: 'la' })]).toEqual([false, false, false]);
});

it('input: `dialog` bỏ được; khoá lạ thì không nhận', () => {
  const base = { projectId: PID, workflowId: 'implement', request: '' };
  expect(input.safeParse(base).success).toBe(true);
  expect(input.safeParse({ ...base, dialog: 'x'.repeat(64) }).success).toBe(true);
  for (const bad of [{ dialog: '' }, { dialog: 'x'.repeat(65) }, { title: 'x' }]) expect(input.safeParse({ ...base, ...bad }).success).toBe(false);
});

it('AC-02-24: cài đặt cũ có `workflowSuggest: true` vẫn hợp lệ và không bật `suggestWorkflow`; bật rồi đặt lại thì về tắt', () => {
  const old = ProjectSettingsV2Schema.parse({ ...DEFAULT_PROJECT_SETTINGS, workflowSuggest: true });
  expect(old.suggestWorkflow).toBeUndefined();
  const on = applyProjectSettingsPatch(old, { suggestWorkflow: true });
  expect(on).toMatchObject({ suggestWorkflow: true, workflowSuggest: true });
  expect(applyProjectSettingsPatch(on, { suggestWorkflow: null }).suggestWorkflow ?? false).toBe(false);
  expect(ProjectUpdateInputSchema.safeParse({ projectId: PID, settings: { suggestWorkflow: null } }).success).toBe(true);
});
