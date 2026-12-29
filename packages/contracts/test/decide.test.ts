import { describe, expect, it } from 'vitest';
import {
  apiEndpoint,
  apiKind,
  AppSettingsSchema,
  BudgetSchema,
  DecideOutputSchema,
  DECIDE_LIMITS,
  DecideWithSchema,
  RenderedDecideWithSchema,
  decideLabels,
  decideLabelWarnings,
  decideRule,
  DecisionBudgetSchema,
  DecisionEscalatedPayloadSchema,
  DecisionGetOutputSchema,
  DecisionListItemSchema,
  DecisionMadePayloadSchema,
  DecisionPointSchema,
  DecisionRecordSchema,
  ProviderQuestionSchema,
  DecisionsAppSettingsSchema,
  DecisionTestInputSchema,
  DecisionTestOutputSchema,
  DEFAULT_DECISIONS_APP_SETTINGS,
  DEFAULT_PROJECT_DECISIONS_SETTINGS,
  effectiveDecisionsMode,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  SessionUsageSchema,
  SettingsPatchSchema,
} from '../src/index.ts';

const ID = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const choiceWith = (extra: Record<string, unknown> = {}) => ({
  state: 'Task: {{session.request}}',
  question: { type: 'choice', instructions: 'What kind of change?', options: { bugfix: 'Fix', feature: 'Add', docs: null } },
  on_uncertain: 'human',
  ...extra,
});
const ok = (v: unknown) => DecideWithSchema.safeParse(v).success;

describe('step decide — with (F14 R16, R17)', () => {
  it('R10, T-14-18: giới hạn độ dài state chỉ áp cho template trong file, không áp cho bản đã điền nội dung', () => {
    const w = (n: number) => choiceWith({ state: 'x'.repeat(n) });
    expect(ok(w(DECIDE_LIMITS.maxStateTemplate))).toBe(true);
    expect(ok(w(DECIDE_LIMITS.maxStateTemplate + 1))).toBe(false);
    expect(RenderedDecideWithSchema.safeParse(w(DECIDE_LIMITS.maxStateTemplate + 1)).success).toBe(true);
    expect(RenderedDecideWithSchema.safeParse(w(0)).success).toBe(false);
    expect(RenderedDecideWithSchema.safeParse(choiceWith({ threshold: 0.5 })).success).toBe(false);
  });

  it('AC-14-09: threshold 0.5 → lỗi validate; biên [0.6, 0.99] hợp lệ', () => {
    expect(ok(choiceWith({ threshold: 0.5 }))).toBe(false);
    expect(ok(choiceWith({ threshold: 0.599 }))).toBe(false);
    expect(ok(choiceWith({ threshold: 0.995 }))).toBe(false);
    expect(ok(choiceWith({ threshold: 0.6 }))).toBe(true);
    expect(ok(choiceWith({ threshold: 0.99 }))).toBe(true);
    expect(ok(choiceWith())).toBe(true);
  });

  it('nhãn khớp [a-z0-9_-]{1,40}, không trùng other, 2–50 phương án', () => {
    const opts = (o: Record<string, string | null>) => ok(choiceWith({ question: { type: 'choice', instructions: 'x', options: o } }));
    expect(opts({ Bugfix: null, docs: null })).toBe(false);
    expect(opts({ 'a b': null, docs: null })).toBe(false);
    expect(opts({ ['a'.repeat(41)]: null, docs: null })).toBe(false);
    expect(opts({ other: null, docs: null })).toBe(false);
    expect(opts({ docs: null })).toBe(false);
    expect(opts(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`o${i}`, null])))).toBe(false);
    expect(opts(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`o${i}`, null])))).toBe(true);
  });

  it('score 2–10 mức; noul không có options; key lạ bị từ chối', () => {
    const score = (n: number) => ok({ state: 's', question: { type: 'score', instructions: 'x', levels: Array.from({ length: n }, (_, i) => `l${i}`) }, on_uncertain: 'fail' });
    expect(score(1)).toBe(false);
    expect(score(2)).toBe(true);
    expect(score(10)).toBe(true);
    expect(score(11)).toBe(false);
    expect(ok({ state: 's', question: { type: 'noul', instructions: 'x', options: {} }, on_uncertain: 'fail' })).toBe(false);
    expect(ok(choiceWith({ retries: 2 }))).toBe(false);
  });

  it('default phải là nhãn hợp lệ của câu hỏi', () => {
    expect(ok(choiceWith({ on_uncertain: { default: 'feature' } }))).toBe(true);
    expect(ok(choiceWith({ on_uncertain: { default: 'other' } }))).toBe(true);
    expect(ok(choiceWith({ on_uncertain: { default: 'featur' } }))).toBe(false);
    const noOther = choiceWith({ question: { type: 'choice', instructions: 'x', options: { a: null, b: null }, other: false }, on_uncertain: { default: 'other' } });
    expect(ok(noOther)).toBe(false);
    expect(ok({ state: 's', question: { type: 'noul', instructions: 'x' }, on_uncertain: { default: 'no' } })).toBe(true);
    expect(ok({ state: 's', question: { type: 'noul', instructions: 'x' }, on_uncertain: { default: 'maybe' } })).toBe(false);
  });

  it('threshold chỉ cho choice / noul, min_confidence chỉ cho score', () => {
    expect(ok({ state: 's', question: { type: 'score', instructions: 'x', levels: ['a', 'b'] }, threshold: 0.8, on_uncertain: 'fail' })).toBe(false);
    expect(ok(choiceWith({ min_confidence: 0.6 }))).toBe(false);
  });

  it('decideLabels / decideRule khớp resolveDecision', () => {
    const w = DecideWithSchema.parse(choiceWith({ threshold: 0.85 }));
    expect(decideLabels(w.question)).toEqual(['bugfix', 'feature', 'docs', 'other']);
    expect(decideRule(w)).toEqual({ threshold: 0.85, labels: ['bugfix', 'feature', 'docs', 'other'] });
    const s = DecideWithSchema.parse({ state: 's', question: { type: 'score', instructions: 'x', levels: ['lo', 'mid', 'hi'] }, min_confidence: 0.6, on_uncertain: 'fail' });
    expect(decideLabels(s.question)).toEqual(['0', '1', '2']);
    expect(decideRule(s)).toEqual({ minConfidence: 0.6 });
  });

  it('output R16 đúng schema', () => {
    const out = { label: 'feature', probability: 0.86, probabilities: { feature: 0.86, bugfix: 0.11 }, confidence: 0.86, source: 'jev', decisionId: ID };
    expect(DecideOutputSchema.safeParse(out).success).toBe(true);
    expect(DecideOutputSchema.safeParse({ ...out, probability: null, source: 'human' }).success).toBe(true);
    expect(DecideOutputSchema.safeParse({ ...out, source: 'agent' }).success).toBe(false);
  });
});

describe('validate §3.8: when tham chiếu nhãn decide (F14 R17)', () => {
  const steps = [
    { id: 'triage', uses: 'decide', with: choiceWith() },
    { id: 'docs-check', uses: 'check', when: 'steps.triage.output.label == docs' },
    { id: 'typo', uses: 'check', when: "steps.triage.output.label != 'feture'" },
    { id: 'other-ok', uses: 'check', when: 'steps.triage.output.label == "other"' },
    { id: 'not-decide', uses: 'check', when: 'steps.plan.output.label == x' },
    { id: 'truthy', uses: 'check', when: 'steps.triage.output.label' },
  ];
  it('cảnh báo nhãn không có, bỏ qua nhãn đúng và bước không phải decide', () => {
    expect(decideLabelWarnings(steps)).toEqual([{ stepId: 'typo', decideStepId: 'triage', label: 'feture', code: 'unknown_decide_label' }]);
  });
  it('bước decide có with sai → không cảnh báo thêm (lỗi đã báo ở quy tắc 2)', () => {
    expect(decideLabelWarnings([{ id: 'triage', uses: 'decide', with: { state: 's' } }, { id: 'typo', uses: 'check', when: 'steps.triage.output.label == feture' }])).toEqual([]);
  });
});

describe('bản ghi decisions + event (02 §10.1, F13 R1, INV-16)', () => {
  const rec = {
    id: ID, sessionId: ID, stepRunId: ID, point: 'step:triage', questionKey: 'q', questionHash: 'a'.repeat(64), stateHash: 'b'.repeat(64),
    question: { type: 'choice', instructions: 'Loại task?', criteria: { bugfix: 'Sửa lỗi', other: null, feature: 'Tính năng' } },
    statePath: `sessions/${ID}/decisions/${ID}.json`, truncated: false, provider: 'jev', profile: 'typesafe', model: 'jev-1.14.0',
    optionSeed: 42, answer: { type: 'choice', choice: 'feature', probabilities: { feature: 0.86, other: 0.14 }, confidence: 0.86 },
    label: 'feature', probability: 0.86, confidence: 0.86, threshold: 0.85, source: 'jev', cause: null, error: null, latencyMs: 400,
    usage: { inputTokens: 900, outputTokens: 61 }, subject: null, createdAt: 1,
  };
  it('bản ghi hợp lệ; lỗi chỉ giữ mã + status + request-id + ≤ 200 ký tự (R8)', () => {
    expect(DecisionRecordSchema.safeParse(rec).success).toBe(true);
    const err = { code: 'invalid', status: 422, requestId: 'req_1', message: 'x'.repeat(200) };
    expect(DecisionRecordSchema.safeParse({ ...rec, source: 'default', cause: 'error', error: err }).success).toBe(true);
    expect(DecisionRecordSchema.safeParse({ ...rec, error: { ...err, message: 'x'.repeat(201) } }).success).toBe(false);
    expect(DecisionRecordSchema.safeParse({ ...rec, error: { ...err, body: '{}' } }).success).toBe(false);
  });
  it('02 §10.1, §5b: bản ghi giữ câu hỏi đúng dạng đã gửi tới provider (`question_json`)', () => {
    const { question: _q, ...noQuestion } = rec;
    expect(DecisionRecordSchema.safeParse(noQuestion).success).toBe(false);
    expect(DecisionRecordSchema.safeParse({ ...rec, question: { type: 'noul', instructions: 'Có cần review lại?' } }).success).toBe(true);
    // dạng tác giả workflow viết (`options`) không phải dạng gửi đi
    expect(DecisionRecordSchema.safeParse({ ...rec, question: { type: 'choice', instructions: 'x', options: { a: 'A', b: 'B' } } }).success).toBe(false);
    const same = { type: 'choice', instructions: 'Trùng mục nào?', criteria: { new: null, 'update:auth-token-refresh': 'Cập nhật', other: null } };
    expect(DecisionRecordSchema.safeParse({ ...rec, point: 'memory.same', question: same, label: 'update:auth-token-refresh' }).success).toBe(true);
    expect(ProviderQuestionSchema.safeParse({ type: 'choice', instructions: 'x', criteria: {} }).success).toBe(false);
    expect(ProviderQuestionSchema.safeParse({ type: 'score', instructions: 'x', criteria: ['thấp', 'cao'] }).success).toBe(true);
    expect(ProviderQuestionSchema.safeParse({ type: 'score', instructions: 'x', criteria: ['một'] }).success).toBe(false);
  });
  it('point: step:<id> hoặc điểm built-in', () => {
    for (const p of ['step:triage', 'approval.scope_drift', 'memory.same']) expect(DecisionPointSchema.safeParse(p).success).toBe(true);
    for (const p of ['triage', 'approval.other', 'step:Bad']) expect(DecisionPointSchema.safeParse(p).success).toBe(false);
  });
  it('payload decision_made / decision_escalated', () => {
    expect(DecisionMadePayloadSchema.safeParse({ decisionId: ID, point: 'step:triage', label: 'feature', probability: 0.86, threshold: 0.85, source: 'jev', model: 'jev-1.14.0' }).success).toBe(true);
    expect(DecisionEscalatedPayloadSchema.safeParse({ decisionId: ID, point: 'step:triage', cause: 'budget' }).success).toBe(true);
    expect(DecisionEscalatedPayloadSchema.safeParse({ decisionId: ID, point: 'step:triage', cause: 'nope' }).success).toBe(false);
  });
});

describe('ngân sách / usage quyết định (02 §14.2, F14 R19)', () => {
  it('budget.decisions {calls, memoryCalls}, memoryCalls ≤ calls; usage.decision tách riêng', () => {
    expect(DecisionBudgetSchema.safeParse({ calls: 50, memoryCalls: 10 }).success).toBe(true);
    expect(DecisionBudgetSchema.safeParse({ calls: 5, memoryCalls: 10 }).success).toBe(false);
    expect(BudgetSchema.safeParse({ tokens: 1, turns: 1, minutes: null, decisions: { calls: 50, memoryCalls: 10 } }).success).toBe(true);
    expect(BudgetSchema.safeParse({ tokens: 1, turns: 1, minutes: null }).success).toBe(true);
    const usage = { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(SessionUsageSchema.safeParse({ ...usage, decision: { calls: 3, inputTokens: 900, outputTokens: 61 } }).success).toBe(true);
  });
});

describe('cài đặt decisions (02 §12, F14 R1–R3, R10)', () => {
  it('AC-14-20 (một phần: khoá model): model phải là bản ghim đầy đủ', () => {
    expect(DecisionsAppSettingsSchema.safeParse(DEFAULT_DECISIONS_APP_SETTINGS).success).toBe(true);
    for (const model of ['jev-1.14', 'jev-latest', 'jev-preview']) expect(DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, model }).success).toBe(false);
    expect(DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, profile: 'aimlapi', model: 'typesafe/jev-1.14' }).success).toBe(true);
    expect(DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, profile: 'aimlapi', model: 'jev-1.14.0' }).success).toBe(false);
  });
  it('F12 R18: timeout 5–30 s, mặc định 15 s', () => {
    expect(DEFAULT_DECISIONS_APP_SETTINGS.timeoutMs).toBe(15_000);
    for (const timeoutMs of [5000, 30_000]) expect(DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, timeoutMs }).success).toBe(true);
    for (const timeoutMs of [4999, 30_001, 60_000]) expect(DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, timeoutMs }).success).toBe(false);
  });
  it('maxStateChars ≤ 100 000; không có trường khoá', () => {
    expect(DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, maxStateChars: 100_001 }).success).toBe(false);
    expect(DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, apiKey: 'sk-x' }).success).toBe(false);
  });
  it('AppSettings: nhóm decisions tuỳ chọn; settings.update nhận từng khoá', () => {
    expect(AppSettingsSchema.shape.decisions.safeParse(undefined).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ decisions: { maxStateChars: 80_000 } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ decisions: { key: 'x' } }).success).toBe(false);
  });
  it('project: mặc định off (INV-17); ràng buộc nhóm deny thắng', () => {
    expect(effectiveDecisionsMode(DEFAULT_PROJECT_DECISIONS_SETTINGS)).toBe('off');
    expect(effectiveDecisionsMode({ mode: 'on', shadow: false })).toBe('on');
    expect(effectiveDecisionsMode({ mode: 'on', shadow: true })).toBe('shadow');
    expect(effectiveDecisionsMode({ mode: 'on', shadow: false }, true)).toBe('off');
  });
});

describe('API F14 (spec §6)', () => {
  it('decisions.list / decisions.get / decisions.status là query, decision.test là command', () => {
    expect(apiKind('decisions.list')).toBe('query');
    expect(apiKind('decisions.status')).toBe('query');
    expect(apiKind('decision.test')).toBe('command');
    expect(Object.hasOwn(ENGINE_QUERIES, 'decision.test')).toBe(false);
    expect(Object.hasOwn(ENGINE_COMMANDS, 'decisions.list')).toBe(false);
    expect(Object.hasOwn(ENGINE_COMMANDS, 'decisions.get')).toBe(false);
  });
  it('decisions.list: limit ≤ 500 (INV-11), key lạ bị từ chối', () => {
    const input = apiEndpoint('decisions.list')?.input;
    if (!input) throw new Error('decisions.list thiếu');
    expect(input.safeParse({ sessionId: ID, point: 'approval.scope_drift' }).success).toBe(true);
    expect(input.safeParse({ limit: 501 }).success).toBe(false);
    expect(input.safeParse({ foo: 1 }).success).toBe(false);
  });
  it('AC-03-09: dòng decisions.list — câu hỏi, xác suất từng phương án, confidence, hasState tuỳ chọn (client cũ không vỡ)', () => {
    const base = {
      id: ID, sessionId: ID, stepRunId: ID, point: 'step:triage', label: 'feature', probability: 0.86, threshold: 0.85, source: 'jev', cause: null,
      model: 'jev-1.14.0', error: null, latencyMs: 412, truncated: false, createdAt: 1,
    };
    expect(DecisionListItemSchema.safeParse(base).success).toBe(true);
    const full = {
      ...base, question: { type: 'choice', instructions: 'What kind of change?', criteria: { feature: 'Add', bugfix: null, other: null } },
      probabilities: { feature: 0.86, bugfix: 0.11, other: 0.03 }, confidence: 0.9, hasState: true,
    };
    expect(DecisionListItemSchema.safeParse(full).success).toBe(true);
    expect(DecisionListItemSchema.safeParse({ ...base, question: null, probabilities: null, confidence: null, hasState: false }).success).toBe(true);
    expect(DecisionListItemSchema.safeParse({ ...full, probabilities: { feature: 1.2 } }).success).toBe(false);
    expect(DecisionListItemSchema.safeParse({ ...full, question: { type: 'choice', instructions: 'x', options: {} } }).success).toBe(false);
    // Danh sách không bao giờ kèm nội dung state.
    expect(DecisionListItemSchema.safeParse({ ...full, state: 'Task: x' }).success).toBe(false);
  });
  it('decisions.get: query theo id; state nguyên văn ≤ 100 000 ký tự, hoặc null kèm lý do (không cả hai, không thiếu cả hai)', () => {
    expect(apiKind('decisions.get')).toBe('query');
    const ep = apiEndpoint('decisions.get');
    if (!ep) throw new Error('decisions.get thiếu');
    expect(ep.input.safeParse({ id: ID }).success).toBe(true);
    expect(ep.input.safeParse({}).success).toBe(false);
    expect(ep.input.safeParse({ id: ID, path: 'x' }).success).toBe(false);
    const base = {
      id: ID, sessionId: ID, stepRunId: null, point: 'approval.scope_drift', label: 'yes', probability: 0.78, threshold: 0.7, source: 'jev', cause: null,
      model: 'jev-1.14.0', error: null, latencyMs: 300, truncated: true, createdAt: 1, hasState: true,
    };
    expect(ep.output).toBe(DecisionGetOutputSchema);
    expect(DecisionGetOutputSchema.safeParse({ ...base, state: '### Task\n<b>x</b>\n[đã cắt]', stateUnavailable: null }).success).toBe(true);
    expect(DecisionGetOutputSchema.safeParse({ ...base, state: 'x'.repeat(100_000), stateUnavailable: null }).success).toBe(true);
    expect(DecisionGetOutputSchema.safeParse({ ...base, state: 'x'.repeat(100_001), stateUnavailable: null }).success).toBe(false);
    for (const why of ['not_sent', 'missing', 'unreadable', 'too_large']) expect(DecisionGetOutputSchema.safeParse({ ...base, state: null, stateUnavailable: why }).success).toBe(true);
    expect(DecisionGetOutputSchema.safeParse({ ...base, state: null, stateUnavailable: null }).success).toBe(false);
    expect(DecisionGetOutputSchema.safeParse({ ...base, state: 'x', stateUnavailable: 'missing' }).success).toBe(false);
    expect(DecisionGetOutputSchema.safeParse({ ...base, state: null, stateUnavailable: 'gone' }).success).toBe(false);
  });
  it('decision.test: mặc định model ghim; output answered / error', () => {
    const i = DecisionTestInputSchema.parse({ state: 'x', question: { type: 'noul', instructions: 'Is it docs?' } });
    expect(i.model).toBe('pinned');
    expect(DecisionTestInputSchema.safeParse({ state: 'x', question: { type: 'noul', instructions: 'x' }, threshold: 0.5 }).success).toBe(false);
    expect(DecisionTestOutputSchema.safeParse({ status: 'error', error: { code: 'auth', status: 401, requestId: null, message: '' } }).success).toBe(true);
    const answered = { status: 'answered', model: 'jev-latest', probabilities: { yes: 0.9 }, confidence: null, score: null, outcome: 'accept', label: 'yes', latencyMs: 300, usage: { inputTokens: 10, outputTokens: 20 }, truncated: false };
    expect(DecisionTestOutputSchema.safeParse(answered).success).toBe(true);
  });
});
