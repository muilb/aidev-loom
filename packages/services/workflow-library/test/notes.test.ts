// T-15-33: dùng khoá `notes` trong workflow người dùng tự viết (F15 R34): sai chỗ thì báo ngay lúc nạp và ở ô soạn, đúng thì không cần cờ.
import { WorkflowSchema } from '@aidev/contracts';
import { loadCatalog, staticNotices } from '@aidev/service-workflow-catalog';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { validateDraft } from '../src/validate.ts';

type Obj = Record<string, unknown>;
const object = (properties: Obj) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const str = { type: 'string' };
const NOTES = { type: 'array', items: object({ outcome: { type: 'string', enum: ['success', 'failure'] }, title: str, what: str }) };
const flow = (over: Obj, config: Obj) => ({
  schema: 'aidev/workflow@1', id: 'tu-viet', title: 'Tự viết',
  steps: [{ id: 'rut-kinh-nghiem', uses: 'agent', ...over, with: { role: 'planner', profile: 'none', prompt: 'x', ...config } }],
});

/** `fieldErrors` hoặc câu của luật khi file bị bỏ; không bị bỏ → mã các lưu ý. */
function load(config: Obj, over: Obj = {}) {
  const data = flow(over, config);
  let bad: unknown = null;
  for (const source of ['user', 'project'] as const) loadCatalog([{ file: 'f.yaml', data }], (_f, message, { rejected }) => { bad = rejected?.fieldErrors ?? message; }, undefined, source);
  return bad ?? staticNotices(WorkflowSchema.parse(data)).map((n) => n.code);
}

describe('khoá notes trong workflow tự viết', () => {
  it.each<[string, Obj]>([
    ['notes: true', { notes: true }],
    ['notes: true thêm vào khuôn riêng', { notes: true, output_schema: object({ verdict: str }) }],
    ['khuôn riêng có notes đúng dạng, không cần cờ', { output_schema: object({ notes: NOTES }) }],
    ['cả hai', { notes: true, output_schema: object({ notes: NOTES }) }],
    ['notes: false', { notes: false }],
  ])('%s → dùng được, không nhắc gì', (_n, config) => {
    expect(load(config)).toEqual([]);
  });

  it('khoá notes dạng khác: có cờ → lỗi ở notes; không cờ → chỉ nhắc là không lưu', () => {
    const output_schema = object({ notes: str });
    expect(load({ notes: true, output_schema })).toEqual({ 'steps.0.with.notes': 'notes_shape' });
    expect(load({ output_schema })).toEqual(['notes_not_used']);
  });

  it('khuôn đang sai → chỉ báo lỗi của khuôn', () => {
    expect(load({ notes: true, output_schema: { ...object({ notes: str }), required: [] } })).toEqual({ 'steps.0.with.output_schema.properties.notes': 'required_missing' });
  });

  it('bước có loop, hay bước không phải agent → lỗi', () => {
    expect(load({ notes: true }, { loop: 'input' })).toBe('steps.0.with.notes: notes_no_loop');
    expect(load({ notes: true }, { uses: 'check', with: undefined })).not.toEqual([]);
  });

  it('ô soạn: lỗi và lưu ý ở đúng dòng, kèm câu dễ hiểu', async () => {
    const at = async (config: Obj) => (await validateDraft({ yaml: stringify(flow({}, config)), prompts: [] }, { promptText: () => Promise.resolve(null) })).issues;
    expect(await at({ notes: true, output_schema: object({ notes: str }) })).toEqual([expect.objectContaining({
      severity: 'error', code: 'notes_shape', path: ['steps', 0, 'with', 'notes'], line: 11,
      message: 'output_schema đã có khoá notes dạng khác nên notes: true không thêm được, hãy đổi tên khoá đó hoặc viết đúng khuôn ghi nhớ',
    })]);
    expect(await at({ output_schema: object({ notes: str }) })).toEqual([expect.objectContaining({ severity: 'warning', code: 'notes_not_used', path: ['steps', 0, 'with', 'output_schema'], line: 11 })]);
  });
});
