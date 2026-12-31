// T-06-61: `fail_when` lúc nạp, ở màn soạn và Xem trước (02 §3.6b, §3.8 quy tắc 10; F06 R18). Mọi workflow ở đây do người dùng tự viết.
import { FindingSchema, WorkflowSchema, type WorkflowSource } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { loadCatalog, staticNotices } from '@aidev/service-workflow-catalog';
import { validateDraft } from '../src/validate.ts';

type Obj = Record<string, unknown>;
const object = (properties: Obj): Obj => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const VERDICT = { type: 'string', enum: ['pass', 'fail'] };
const LOI = { type: ['string', 'null'] };
const ITEM = { message: { type: 'string' }, file: LOI, line: { type: ['integer', 'null'] }, severity: { type: 'string', enum: ['critical', 'major', 'minor', 'info'] } };
const list = (item: Obj): Obj => ({ type: 'array', items: object(item) });
const soat = (over: Obj = {}, schema: Obj | null = object({ verdict: VERDICT })): Obj => ({
  id: 'soat', uses: 'agent', fail_when: 'output.structured.verdict == fail', ...over,
  with: { role: 'reviewer', profile: 'read-only', prompt: 'x', ...(schema ? { output_schema: schema } : {}) },
});
const flow = (...steps: Obj[]): Obj => ({ schema: 'aidev/workflow@1', id: 'tu-viet', title: 'Tự viết', steps });

/** `fieldErrors` khi file bị bỏ; câu của luật khi chưa qua schema; null khi dùng được. */
function load(data: Obj, source: WorkflowSource = 'user') {
  let out: Record<string, string> | string | null = null;
  loadCatalog([{ file: 'f.yaml', data }], (_f, message, { rejected }) => { out = rejected?.fieldErrors ?? message; }, undefined, source);
  return out as Record<string, string> | string | null;
}
const when = (fail_when: string, schema: Obj) => load(flow(soat({ fail_when }, object(schema))));

describe('fail_when đối chiếu với output_schema', () => {
  it.each<[string, Obj]>([
    ['output.structured.verdict == fail', { verdict: VERDICT }],
    ['output.structured.verdict != "pass"', { verdict: { const: 'pass' } }],
    ['not output.structured.ok', { ok: { type: 'boolean' } }],
    ['output.structured.diem.so == 3', { diem: object({ so: { type: 'integer' } }) }],
    ['output.structured.findings', { findings: list(ITEM) }],
    ['output.structured.loi != null', { loi: LOI }],
    ['output.structured.x.y == a', { x: { anyOf: [object({ y: { type: 'string' } }), object({ y: { enum: ['a'] } })] } }],
  ])('%s → dùng được ở mọi nguồn', (expr, schema) => {
    for (const s of ['built-in', 'user', 'project'] as const) expect(load(flow(soat({ fail_when: expr }, object(schema))), s)).toBeNull();
  });

  it.each<[string, string, Obj, string]>([
    ['nhãn không có trong enum', 'output.structured.verdict == fial', { verdict: VERDICT }, 'fail_when_value'],
    ['sai kiểu', 'output.structured.ok == "false"', { ok: { type: 'boolean' } }, 'fail_when_value'],
    ['số lẻ với integer', 'output.structured.n == 1.5', { n: { type: 'integer' } }, 'fail_when_value'],
    ['so null với khoá không cho null', 'output.structured.verdict == null', { verdict: VERDICT }, 'fail_when_value'],
    ['khoá không có', 'output.structured.verdct == fail', { verdict: VERDICT }, 'fail_when_unknown_key'],
    ['khoá trùng tên thuộc tính của object', 'output.structured.constructor', { verdict: VERDICT }, 'fail_when_unknown_key'],
    ['đi vào giá trị đơn', 'output.structured.verdict.x', { verdict: VERDICT }, 'fail_when_unknown_key'],
    ['đi vào mảng', 'output.structured.findings.0.message == a', { findings: list(ITEM) }, 'fail_when_unknown_key'],
    ['khoá chỉ có ở một nhánh', 'output.structured.x.y == a', { x: { anyOf: [object({ y: { type: 'string' } }), object({ z: { type: 'string' } })] } }, 'fail_when_unknown_key'],
  ])('AC-06-43: %s → lỗi đúng trường', (_n, expr, schema, code) => {
    expect(when(expr, schema)).toEqual({ 'steps.0.fail_when': code });
  });

  it.each<[string, Obj]>([
    ['output.structured.v == fail', { v: { type: ['string', 'null'] } }],
    ['output.structured.v == fail', { v: { anyOf: [VERDICT, { type: 'null' }] } }],
    ['output.structured.v == fail', { v: { enum: ['fail', null] } }],
    ['output.structured.v', { v: LOI }],
    ['not output.structured.v', { v: LOI }],
    ['output.structured.x.y == a', { x: { anyOf: [object({ y: { type: 'string' } }), { type: 'null' }] } }],
  ])('AC-06-53: %s mà khoá cho phép null → lỗi', (expr, schema) => {
    expect(when(expr, schema)).toEqual({ 'steps.0.fail_when': 'fail_when_nullable' });
  });

  it('AC-06-43: sai chỗ đặt hoặc thiếu khuôn → câu của đúng luật', () => {
    const says = (step: Obj) => load(flow(step));
    expect(says(soat({}, null))).toBe('steps.0.fail_when: fail_when_needs_schema');
    expect(says(soat({ loop: 'input' }))).toBe('steps.0.fail_when: fail_when_agent_only');
    expect(says({ id: 'test', uses: 'check', with: { checks: ['unit'] }, fail_when: 'output.structured.ok' })).toBe('steps.0.fail_when: fail_when_agent_only');
    for (const bad of ['output.finalText', 'steps.soat.output.structured.ok', 'output.structured.', 'output.structured', 'output.structured.a and b']) {
      expect(says(soat({ fail_when: bad })), bad).toBe('steps.0.fail_when: fail_when_syntax');
    }
  });

  it('khuôn đang sai → chỉ báo lỗi của khuôn, không báo thêm fail_when', () => {
    expect(load(flow(soat({ fail_when: 'output.structured.khong' }, { ...object({ ok: { type: 'boolean' } }), required: [] })))).toEqual({
      'steps.0.with.output_schema.properties.ok': 'required_missing',
    });
  });

  it('AC-06-48: bước agent có fail_when không thay check hay review trước git.pr', () => {
    const pr = { id: 'pr', uses: 'git.pr' };
    expect(load(flow(soat(), pr))).toEqual({ 'steps.1.uses': 'pr_without_check' });
    expect(load(flow(soat(), { id: 'test', uses: 'check', with: { checks: ['unit'] } }, pr))).toBeNull();
  });
});

describe('lưu ý findings_not_used', () => {
  const notes = (schema: Obj, over: Obj = {}) => staticNotices(WorkflowSchema.parse(flow(soat(over, object({ verdict: VERDICT, ...schema }))))).map((n) => n.code);

  it.each<[string, Obj, boolean]>([
    ['không có findings', {}, false],
    ['đủ khoá', { findings: list(ITEM) }, false],
    ['chỉ có message', { findings: list({ message: { type: 'string' } }) }, false],
    ['có thêm khoá riêng', { findings: list({ ...ITEM, goi_y: { type: 'string' } }) }, false],
    ['thiếu message', { findings: list({ file: LOI }) }, true],
    ['mức độ đặt tên khác', { findings: list({ message: { type: 'string' }, severity: { type: 'string', enum: ['nang', 'nhe'] } }) }, true],
    ['mức độ là chữ tự do', { findings: list({ message: { type: 'string' }, severity: { type: 'string' } }) }, true],
    ['mảng chuỗi', { findings: { type: 'array', items: { type: 'string' } } }, true],
    ['là chuỗi', { findings: { type: 'string' } }, true],
  ])('%s', (_n, schema, noted) => {
    expect(notes(schema)).toEqual(noted ? ['findings_not_used'] : []);
  });

  it('bước không có fail_when thì không nhắc', () => {
    expect(notes({ findings: { type: 'string' } }, { fail_when: undefined })).toEqual([]);
  });

  it('màn soạn: lỗi và lưu ý ở đúng dòng', async () => {
    const yaml = (expr: string) => `schema: aidev/workflow@1
id: tu-viet
title: T
steps:
  - id: soat
    uses: agent
    fail_when: ${expr}
    with:
      role: reviewer
      profile: read-only
      prompt: x
      output_schema: { type: object, additionalProperties: false, required: [ok, findings], properties: { ok: { type: boolean }, findings: { type: string } } }
`;
    const at = async (expr: string) => (await validateDraft({ yaml: yaml(expr) }, { promptText: () => Promise.resolve(null) })).issues.map((i) => [i.line, i.severity, i.code]);
    expect(await at('not output.structured.ok')).toEqual([[12, 'warning', 'findings_not_used']]);
    expect(await at('output.structured.okk')).toEqual([[7, 'error', 'fail_when_unknown_key'], [12, 'warning', 'findings_not_used']]);
  });
});

it('finding nguồn agent:<id bước>: nhận đúng dạng id bước', () => {
  const ok = (source: string) => FindingSchema.safeParse({ file: null, line: null, severity: 'major', message: 'x', source }).success;
  expect(['agent:soat', 'agent:soat-2', 'review', 'check:unit'].map(ok)).toEqual([true, true, true, true]);
  expect(['agent:', 'agent', 'agent:Soat', 'agent:a b'].map(ok)).toEqual([false, false, false, false]);
});
