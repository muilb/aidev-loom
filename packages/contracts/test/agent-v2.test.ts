import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AgentEventSchema,
  AgentHandoffPayloadSchema,
  AppGuardSchema,
  AppSettingsSchema,
  GuardDefSchema,
  SecuritySettingsSchema,
  SettingsPatchSchema,
  StrictSchemaError,
  ToolBlockedPayloadSchema,
  checkStrictJsonSchema,
  strictJsonSchemaToZod,
  type AgentProvider,
  type AgentRunInput,
} from '../src/index.ts';

const RUN_ID = '01J00000000000000000000000';

/** Schema reviewer viết bằng zod rồi xuất JSON Schema (ADR-003 mục 1). */
const REVIEW = z.strictObject({
  verdict: z.enum(['pass', 'fail']),
  score: z.number().int().min(0).max(10),
  note: z.string().max(200).nullable(),
  findings: z.array(z.strictObject({ file: z.string(), line: z.number().int().nullable(), severity: z.enum(['minor', 'major']) })).max(50),
  kind: z.literal('review'),
  mixed: z.union([z.string(), z.number()]),
});
const REVIEW_JSON = z.toJSONSchema(REVIEW) as Record<string, unknown>;

const obj = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
  ...extra,
});
const codes = (schema: unknown) => checkStrictJsonSchema(schema).map((i) => `${i.code}@${i.path}`);

describe('AC-06-35 (một phần): kiểm JSON Schema tập con strict (ADR-003, 02 §3.8 quy tắc 9)', () => {
  it('AC-06-35: schema xuất từ zod strictObject (nullable, enum, const, union kiểu, mảng object) hợp lệ', () => {
    expect(checkStrictJsonSchema(REVIEW_JSON)).toEqual([]);
  });

  it('AC-06-35: khoá tuỳ chọn thật (thiếu trong required) → required_missing; required lạ → required_unknown', () => {
    const s = { ...obj({ a: { type: 'string' } }), properties: { a: { type: 'string' }, b: { type: 'number' } }, required: ['a', 'c'] };
    expect(codes(s)).toEqual(['required_missing@/properties/b', 'required_unknown@/required']);
  });

  it('AC-06-35: thiếu additionalProperties: false ở gốc hoặc object lồng → additional_properties', () => {
    expect(codes({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] })).toEqual(['additional_properties@']);
    const nested = obj({ o: { type: 'object', properties: {}, required: [], additionalProperties: true } });
    expect(codes(nested)).toEqual(['additional_properties@/properties/o']);
  });

  it('AC-06-35: khoá ngoài tập con ($ref, oneOf, format, patternProperties, $schema lồng) → unsupported_keyword', () => {
    const s = obj({
      r: { $ref: '#/$defs/x' },
      o: { oneOf: [{ type: 'string' }] },
      f: { type: 'string', format: 'email' },
      p: { type: 'object', properties: {}, required: [], additionalProperties: false, patternProperties: {} },
      n: { $schema: 'x', type: 'string' },
    });
    expect(codes(s)).toEqual(expect.arrayContaining([
      'unsupported_keyword@/properties/r/$ref',
      'missing_type@/properties/r',
      'unsupported_keyword@/properties/o/oneOf',
      'unsupported_keyword@/properties/f/format',
      'unsupported_keyword@/properties/p/patternProperties',
      'unsupported_keyword@/properties/n/$schema',
    ]));
  });

  it('AC-06-35: khoá của kiểu khác (minLength trên number), type lạ, gốc không phải object → lỗi', () => {
    expect(codes(obj({ a: { type: 'number', minLength: 1 } }))).toEqual(['unsupported_keyword@/properties/a/minLength']);
    expect(codes(obj({ a: { type: 'date' } }))).toEqual(['unsupported_type@/properties/a/type']);
    expect(codes({ type: 'array', items: { type: 'string' } })).toEqual(['root_not_object@']);
    expect(codes(['x'])).toEqual(['not_object@']);
  });

  it('AC-06-35: giá trị keyword sai (pattern hỏng, enum rỗng, maxItems âm, array thiếu items) → invalid_keyword', () => {
    const s = obj({
      p: { type: 'string', pattern: '(' },
      e: { type: 'string', enum: [] },
      m: { type: 'array', items: { type: 'string' }, maxItems: -1 },
      i: { type: 'array' },
    });
    expect(codes(s)).toEqual([
      'invalid_keyword@/properties/p/pattern',
      'invalid_keyword@/properties/e/enum',
      'invalid_keyword@/properties/m/maxItems',
      'invalid_keyword@/properties/i',
    ]);
  });

  it('AC-06-35: lồng quá 10 mức → too_deep', () => {
    let node: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 10; i++) node = obj({ x: node });
    expect(codes(node)).toEqual([]);
    expect(codes(obj({ x: node }))).toEqual(['too_deep@' + '/properties/x'.repeat(11)]);
  });
});

describe('AC-06-35 (một phần): đổi tập con strict sang zod để engine validate lại structured (ADR-003 mục 4)', () => {
  const v = strictJsonSchemaToZod(REVIEW_JSON);
  const ok = { verdict: 'fail', score: 3, note: null, findings: [{ file: 'a.ts', line: null, severity: 'major' }], kind: 'review', mixed: 2 };

  it('AC-06-35: output đúng schema → hợp lệ, giữ nguyên giá trị', () => {
    expect(v.parse(ok)).toEqual(ok);
    expect(REVIEW.parse(ok)).toEqual(ok);
  });

  it('AC-06-35: khoá thừa, thiếu khoá, null ở khoá không nullable, sai enum / const / khoảng số → lỗi', () => {
    for (const bad of [
      { ...ok, extra: 1 },
      { ...ok, note: undefined },
      { ...ok, verdict: null },
      { ...ok, verdict: 'maybe' },
      { ...ok, kind: 'other' },
      { ...ok, score: 11 },
      { ...ok, score: 1.5 },
      { ...ok, mixed: true },
      { ...ok, findings: [{ file: 'a.ts', line: 1, severity: 'major', x: 1 }] },
    ]) {
      expect(v.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('AC-06-35: pattern, minLength / maxItems, exclusiveMinimum, type mảng có null, const null', () => {
    const z2 = strictJsonSchemaToZod(obj({
      id: { type: 'string', pattern: '^[A-Z]+-[0-9]+$', minLength: 3 },
      tags: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 2 },
      ratio: { type: 'number', exclusiveMinimum: 0 },
      maybe: { type: ['integer', 'null'] },
      gone: { const: null },
    }));
    expect(z2.safeParse({ id: 'AB-1', tags: ['x'], ratio: 0.5, maybe: null, gone: null }).success).toBe(true);
    expect(z2.safeParse({ id: 'ab-1', tags: ['x'], ratio: 0.5, maybe: 1, gone: null }).success).toBe(false);
    expect(z2.safeParse({ id: 'AB-1', tags: [], ratio: 0.5, maybe: 1, gone: null }).success).toBe(false);
    expect(z2.safeParse({ id: 'AB-1', tags: ['x'], ratio: 0, maybe: 1, gone: null }).success).toBe(false);
    expect(z2.safeParse({ id: 'AB-1', tags: ['x'], ratio: 1, maybe: 1.5, gone: null }).success).toBe(false);
  });

  it('AC-06-35: schema ngoài tập con → StrictSchemaError kèm danh sách lỗi, không dựng zod gần đúng', () => {
    let err: unknown;
    try {
      strictJsonSchemaToZod({ type: 'object', properties: { a: { type: 'string' } } });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(StrictSchemaError);
    expect((err as StrictSchemaError).issues.map((i) => i.code)).toEqual(['additional_properties', 'required_missing']);
  });
});

describe('contract agent Phase 2 của F06 (T-06-15)', () => {
  it('done.contextTokens tuỳ chọn, số nguyên ≥ 0 (F06 R15)', () => {
    const done = { type: 'done', sdkSessionId: 's1', finalText: '' };
    expect(AgentEventSchema.parse({ ...done, contextTokens: 62_000 })).toMatchObject({ contextTokens: 62_000 });
    expect(AgentEventSchema.safeParse(done).success).toBe(true);
    expect(AgentEventSchema.safeParse({ ...done, contextTokens: -1 }).success).toBe(false);
  });

  it('tool_blocked.guard: tên guard khi bị guard script chặn (02 §7.3 bước 4)', () => {
    const e = { type: 'tool_blocked', id: 't1', name: 'Read', rule: 'guard', reason: 'dữ liệu khách hàng' };
    expect(AgentEventSchema.parse({ ...e, guard: 'no-customer-data' })).toMatchObject({ guard: 'no-customer-data' });
    expect(AgentEventSchema.safeParse(e).success).toBe(true);
    expect(ToolBlockedPayloadSchema.parse({ stepRunId: RUN_ID, tool: 'Read', rule: 'guard', reason: 'x', guard: 'no-customer-data' }).guard).toBe('no-customer-data');
    // Shape kernel Phase 1 đang ghi vẫn hợp lệ.
    expect(ToolBlockedPayloadSchema.safeParse({ stepRunId: RUN_ID, tool: 'Read', rule: 'sensitive', reason: 'x' }).success).toBe(true);
    expect(ToolBlockedPayloadSchema.safeParse({ stepRunId: RUN_ID, tool: 'Read', rule: 'guard', reason: 'x', guard: 'Bad Name' }).success).toBe(false);
  });

  it('payload agent_handoff {fromSdkSession, reason} chỉ nhận context_full / session_not_found (F06 R15)', () => {
    expect(AgentHandoffPayloadSchema.parse({ stepRunId: RUN_ID, fromSdkSession: 'sdk-1', reason: 'context_full' }).reason).toBe('context_full');
    expect(AgentHandoffPayloadSchema.safeParse({ stepRunId: RUN_ID, fromSdkSession: 'sdk-1', reason: 'session_not_found' }).success).toBe(true);
    expect(AgentHandoffPayloadSchema.safeParse({ stepRunId: RUN_ID, fromSdkSession: 'sdk-1', reason: 'other' }).success).toBe(false);
    expect(AgentHandoffPayloadSchema.safeParse({ stepRunId: RUN_ID, fromSdkSession: '', reason: 'context_full' }).success).toBe(false);
  });

  it('AgentRunInput nhận plugin / skills / denyRules; provider cài thêm cổng file phiên (F06 R2b, R17, F13 R9)', async () => {
    const input: Pick<AgentRunInput, 'plugin' | 'skills' | 'denyRules'> = {
      plugin: { path: 'C:/aidev/plugins/s1' },
      skills: ['review'],
      denyRules: ['Read(~/.ssh/**)', 'Edit(~/.ssh/**)'],
    };
    expect(input.skills).toEqual(['review']);
    const seen: string[][] = [];
    const files: Pick<AgentProvider, 'sessionFilesSize' | 'deleteSessionFiles'> = {
      sessionFilesSize: (ids) => Promise.resolve({ bytes: ids.length * 10 }),
      deleteSessionFiles: (ids) => {
        seen.push([...ids]);
        return Promise.resolve({ deleted: ids.length });
      },
    };
    await expect(files.sessionFilesSize?.(['a', 'b'])).resolves.toEqual({ bytes: 20 });
    await expect(files.deleteSessionFiles?.(['a'])).resolves.toEqual({ deleted: 1 });
    expect(seen).toEqual([['a']]);
  });
});

describe('khoá settings guard cấp app (Settings › Bảo mật, 02 §7.3, F12 R17)', () => {
  const guard = { name: 'no-customer-data', match: { tools: ['Read', 'Grep'] }, run: ['node', 'C:/g/x.js'], timeout: 5, enabled: true };

  it('mode mặc định persistent; match vắng = mọi tool; timeout 1–10 giây', () => {
    expect(AppGuardSchema.parse(guard).mode).toBe('persistent');
    expect(GuardDefSchema.parse({ name: 'g', run: ['x'], timeout: 10 })).toEqual({ name: 'g', run: ['x'], mode: 'persistent', timeout: 10 });
    expect(AppGuardSchema.safeParse({ ...guard, timeout: 11 }).success).toBe(false);
    expect(AppGuardSchema.safeParse({ ...guard, timeout: 0 }).success).toBe(false);
    expect(AppGuardSchema.safeParse({ ...guard, run: [] }).success).toBe(false);
    expect(AppGuardSchema.safeParse({ ...guard, mode: 'shell' }).success).toBe(false);
    expect(AppGuardSchema.safeParse({ ...guard, extra: 1 }).success).toBe(false);
  });

  it('security.guards: mặc định rỗng, giữ thứ tự, tên trùng → lỗi; patch được qua settings.update', () => {
    expect(SecuritySettingsSchema.parse({ readScope: 'worktree', guards: [] }).guards).toEqual([]);
    const two = [guard, { ...guard, name: 'second', enabled: false }];
    expect(SecuritySettingsSchema.parse({ readScope: 'worktree', guards: two }).guards.map((g) => g.name)).toEqual(['no-customer-data', 'second']);
    expect(SecuritySettingsSchema.safeParse({ readScope: 'worktree', guards: [guard, guard] }).success).toBe(false);
    expect(SecuritySettingsSchema.safeParse({ readScope: 'worktree' }).success).toBe(false);
    expect(SettingsPatchSchema.parse({ security: { guards: [guard] } }).security?.guards).toHaveLength(1);
    expect(AppSettingsSchema.shape.security).toBe(SecuritySettingsSchema);
  });
});
