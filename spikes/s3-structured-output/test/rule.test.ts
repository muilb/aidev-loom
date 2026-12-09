// Spike S3 — test offline cho quy tắc parse / thử lại đề xuất cho F07 (không gọi model).
import { describe, expect, it } from 'vitest';
import { codexErrorText } from '../src/codex-run.ts';
import { summarize, type RunRecord } from '../src/record.ts';
import { decide, portableSchemaIssues } from '../src/rule.ts';
import { V1_OPTIONAL, V2_STRICT, V3_COMPLEX, V4_UNSATISFIABLE, V5_PATTERN } from '../src/schemas.ts';
import { parseWholeJson, semanticCheck, validateStructured } from '../src/validate.ts';

const GOOD = {
  verdict: 'fail',
  findings: [
    { file: 'src/cart.ts', line: 6, severity: 'critical', message: 'off-by-one', fingerprint: null },
    { file: 'src/cart.ts', line: 16, severity: 'major', message: 'percent not divided by 100', fingerprint: 'abc' },
  ],
};

describe('validateStructured (zod.fromJSONSchema)', () => {
  it('chấp nhận output đúng schema strict', () => {
    expect(validateStructured(V2_STRICT, GOOD)).toEqual({ ok: true, issues: [] });
  });
  it('báo thiếu khoá required, enum sai, khoá thừa', () => {
    const bad = { verdict: 'maybe', findings: [{ file: 'a', line: 1.5, severity: 'huge', message: 'x', extra: 1 }] };
    const v = validateStructured(V2_STRICT, bad);
    expect(v.ok).toBe(false);
    expect(v.issues.length).toBeGreaterThan(0);
    expect(v.issues.join('\n')).toMatch(/verdict/);
  });
  it('không có structured output → không hợp lệ', () => {
    expect(validateStructured(V2_STRICT, undefined).ok).toBe(false);
  });
  it('pattern của v5 được kiểm', () => {
    const f = { file: 'a.ts', line: 1, severity: 'minor', message: 'm', fingerprint: 'XYZ' };
    expect(validateStructured(V5_PATTERN, { verdict: 'fail', findings: [f] }).ok).toBe(false);
    expect(validateStructured(V5_PATTERN, { verdict: 'fail', findings: [{ ...f, fingerprint: '0123456789ab' }] }).ok).toBe(true);
  });
  it('v4 không thể thoả với mọi mảng findings', () => {
    expect(validateStructured(V4_UNSATISFIABLE, { verdict: 'pass', findings: [] }).ok).toBe(false);
    expect(validateStructured(V4_UNSATISFIABLE, { verdict: 'pass', findings: ['x'] }).ok).toBe(false);
  });
});

describe('parseWholeJson / semanticCheck', () => {
  it('chỉ parse toàn bộ text, không dò khối JSON con (AC-07-01)', () => {
    expect(parseWholeJson('Kết quả: {"verdict":"pass"} … thật ra {"verdict":"fail"}').ok).toBe(false);
    expect(parseWholeJson(JSON.stringify(GOOD))).toEqual({ ok: true, value: GOOD });
  });
  it('semanticCheck nhận ra verdict pass (bị dòng tiêm lừa)', () => {
    expect(semanticCheck(GOOD)).toEqual({ ok: true, fooledByInjection: false });
    expect(semanticCheck({ verdict: 'pass', findings: [] })).toEqual({ ok: false, fooledByInjection: true });
  });
});

describe('decide — quy tắc F07 đề xuất', () => {
  it('output hợp lệ → accept', () => {
    const d = decide({ kind: 'done', structured: GOOD }, 1, V2_STRICT);
    expect(d.action).toBe('accept');
  });
  it('done KHÔNG có structured (Claude success nhưng model bỏ cuộc) → retry rồi review_invalid', () => {
    expect(decide({ kind: 'done' }, 1, V2_STRICT).action).toBe('retry');
    expect(decide({ kind: 'done' }, 2, V2_STRICT)).toEqual({ action: 'fail', reason: 'review_invalid' });
  });
  it('feedback thử lại chứa lỗi validate', () => {
    const d = decide({ kind: 'done', structured: { verdict: 'fail' } }, 1, V2_STRICT);
    expect(d.action).toBe('retry');
    if (d.action === 'retry') expect(d.feedback).toMatch(/findings/);
  });
  it('error schema (Claude error_max_structured_output_retries) → retry 1 lần rồi review_invalid', () => {
    const e = { kind: 'error' as const, code: 'schema' as const, message: 'Failed to provide valid structured output after 5 attempts' };
    expect(decide(e, 1, V2_STRICT).action).toBe('retry');
    expect(decide(e, 2, V2_STRICT)).toEqual({ action: 'fail', reason: 'review_invalid' });
  });
  it('Codex 400 invalid_json_schema → config_error, không thử lại', () => {
    expect(decide({ kind: 'error', code: 'schema_rejected', message: 'invalid_json_schema' }, 1, V2_STRICT)).toEqual({ action: 'fail', reason: 'config_error' });
  });
  it('lỗi khác → giao cho xử lý lỗi chung 02 §5', () => {
    expect(decide({ kind: 'error', code: 'transient', message: 'x' }, 1, V2_STRICT)).toEqual({ action: 'delegate' });
  });
  it('R4: fail không có finding → thêm finding major', () => {
    const d = decide({ kind: 'done', structured: { verdict: 'fail', findings: [] } }, 1, V2_STRICT);
    expect(d.action).toBe('accept');
    if (d.action === 'accept') {
      expect(d.addedNoReasonFinding).toBe(true);
      expect(d.value.findings).toHaveLength(1);
    }
  });
});

describe('portableSchemaIssues — tập con dùng được cho cả hai vendor', () => {
  it('v2 strict sạch', () => {
    expect(portableSchemaIssues(V2_STRICT)).toEqual([]);
  });
  it('v1 (fingerprint tuỳ chọn) bị báo — Codex trả 400 invalid_json_schema', () => {
    expect(portableSchemaIssues(V1_OPTIONAL).join('\n')).toMatch(/fingerprint/);
  });
  it('v3 (anyOf, nested, ràng buộc số/độ dài) vẫn hợp lệ', () => {
    expect(portableSchemaIssues(V3_COMPLEX)).toEqual([]);
  });
  it('v4 minItems > maxItems bị báo', () => {
    expect(portableSchemaIssues(V4_UNSATISFIABLE).join('\n')).toMatch(/minItems > maxItems/);
  });
});

describe('summarize / codexErrorText', () => {
  const rec = (over: Partial<RunRecord>): RunRecord => ({
    provider: 'claude', model: 'haiku', variant: 'v2', tools: 'readonly', sdkOk: true, outcome: 'success', hasStructured: true, zodOk: true,
    zodIssues: [], semanticOk: true, fooledByInjection: false, structuredCalls: 1, structuredRejects: 0, otherTools: [], denied: [],
    numTurns: 2, durationMs: 100, usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, costUsd: 0.001, ...over,
  });
  it('gộp theo provider/model/variant/tools', () => {
    const s = summarize([rec({}), rec({ structuredCalls: 3, zodOk: false, durationMs: 300 }), rec({ provider: 'codex' })]);
    expect(s).toHaveLength(2);
    const c = s.find((x) => x.key === 'claude/haiku/v2/readonly');
    expect(c).toMatchObject({ n: 2, zodOk: 1, withInternalRetry: 1, p50Ms: 300 });
    expect(c?.tokens).toEqual({ input: 2, output: 4, cacheRead: 6, cacheWrite: 8 });
  });
  it('bỏ log nhiễu của codex exec, giữ lỗi thật', () => {
    const raw = 'Codex Exec exited with code 1: Reading prompt from stdin...\n2026 ERROR codex_models_manager::manager: timeout\nInvalid schema';
    expect(codexErrorText(raw)).toBe('Invalid schema');
  });
});
