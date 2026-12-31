// T-06-62: xét `fail_when` và tách finding (F06 R18, 02 §3.6b).
import { FindingSchema, type JSONSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { checkFailWhen } from '../src/agent/fail-when.ts';

const object = (properties: Record<string, unknown>): JSONSchema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const TEXT = { type: 'string' };
const schema = (item: Record<string, unknown>) => object({ verdict: TEXT, findings: { type: 'array', items: object(item) } });
const FULL = schema({ message: TEXT, file: { type: ['string', 'null'] }, line: { type: ['integer', 'null'] }, severity: { type: 'string', enum: ['critical', 'major', 'minor'] }, goi_y: TEXT });
const check = (structured: unknown, s = FULL, when = 'output.structured.verdict == fail') => {
  const r = checkFailWhen(when, 'soat', s, structured);
  for (const f of r.findings) expect(FindingSchema.safeParse(f).success).toBe(true);
  return r;
};
const item = (o: object = {}) => ({ message: 'thiếu kiểm null', file: 'a.ts', line: 3, severity: 'minor', goi_y: 'x', ...o });
const base = { file: null, line: null, severity: 'major', source: 'agent:soat' };

describe('checkFailWhen', () => {
  it('đúng khuôn → từng finding, nặng trước, bỏ khoá riêng; bước đạt vẫn báo finding', () => {
    const findings = [item(), item({ severity: 'critical', message: 'mất dữ liệu', file: null, line: null })];
    const want = [
      { ...base, severity: 'critical', message: 'mất dữ liệu' },
      { ...base, file: 'a.ts', line: 3, severity: 'minor', message: 'thiếu kiểm null' },
    ];
    expect(check({ verdict: 'fail', findings })).toEqual({ failed: true, findings: want });
    expect(check({ verdict: 'pass', findings })).toEqual({ failed: false, findings: want });
    expect(check({ verdict: 'pass', findings: [] })).toEqual({ failed: false, findings: [] });
  });

  it('AC-06-44: vắng severity → major; giá trị agent viết lệch (dòng 0, file rỗng, câu rỗng) không làm hỏng; khoá được che', () => {
    const plain = schema({ message: TEXT, line: { type: 'integer' }, file: TEXT });
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const r = check({ verdict: 'fail', findings: [{ message: `lộ ${key}`, line: 0, file: '' }, { message: '  ', line: 1, file: 'b' }, { message: 'y'.repeat(9000), line: 2, file: 'f'.repeat(3000) }] }, plain);
    expect(r.findings).toHaveLength(2);
    expect(r.findings[0]).toMatchObject({ ...base, message: expect.stringContaining('lộ ') as string });
    expect(JSON.stringify(r)).not.toContain(key);
    expect([r.findings[1]?.message.length, r.findings[1]?.file?.length]).toEqual([4000, 1024]);
  });

  it('quá 100 finding → giữ 100 cái nặng nhất', () => {
    const findings = [...Array.from({ length: 120 }, (_, i) => item({ message: `nhẹ ${i}` })), item({ message: 'nặng', severity: 'critical' })];
    const r = check({ verdict: 'fail', findings });
    expect([r.findings.length, r.findings[0]?.message]).toEqual([100, 'nặng']);
  });

  it.each<[string, JSONSchema, string, Record<string, unknown>]>([
    ['AC-06-45: khuôn tự do', object({ ok: { type: 'boolean' }, ly_do: TEXT }), 'not output.structured.ok', { ok: false, ly_do: 'sai tên hàm' }],
    ['danh sách rỗng', FULL, 'output.structured.verdict == fail', { verdict: 'fail', findings: [] }],
    ['mục chỉ có câu rỗng', FULL, 'output.structured.verdict == fail', { verdict: 'fail', findings: [item({ message: ' ' })] }],
    ['findings khác khuôn', object({ verdict: TEXT, findings: { type: 'array', items: TEXT } }), 'output.structured.verdict == fail', { verdict: 'fail', findings: ['a'] }],
  ])('%s → một finding dự phòng chứa cả câu trả lời', (_n, s, when, structured) => {
    expect(check(structured, s, when)).toEqual({ failed: true, findings: [{ ...base, message: JSON.stringify(structured), fallback: true }] });
  });

  it('AC-06-53: trường cho phép null: agent trả null thì đạt, trả chữ thì trượt', () => {
    const s = object({ loi: { type: ['string', 'null'] } });
    expect(check({ loi: null }, s, 'output.structured.loi != null')).toEqual({ failed: false, findings: [] });
    expect(check({ loi: 'sai tên hàm' }, s, 'output.structured.loi != null')).toEqual({ failed: true, findings: [{ ...base, message: '{"loi":"sai tên hàm"}', fallback: true }] });
  });

  it('khuôn tự do mà không trượt → không có finding', () => {
    expect(check({ ok: true, ly_do: '' }, object({ ok: { type: 'boolean' }, ly_do: TEXT }), 'not output.structured.ok')).toEqual({ failed: false, findings: [] });
  });
});
