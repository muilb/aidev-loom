// T-05-29: gợi ý khi gõ theo chỗ con trỏ (F05 R4), đọc từ JSON Schema thật của engine.
import { workflowJsonSchemas } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { completionsFrom } from './completions.ts';

const schema = workflowJsonSchemas();
const suggest = completionsFrom({ schema, roles: [{ id: 'reviewer', base: 'reviewer' }, { id: 'docs', base: 'assistant' }], required: 'bắt buộc' });
/** `|` là con trỏ; chữ đang gõ tính như ô soạn. */
function at(marked: string) {
  const pos = marked.indexOf('|');
  const text = marked.replace('|', '');
  const from = pos - (/[\w./-]+$/.exec(text.slice(0, pos))?.[0].length ?? 0);
  return suggest({ text, from, pos });
}
const labels = (marked: string) => at(marked).map((c) => c.label);
const keys = (s: unknown) => Object.keys((s as { properties: object }).properties);
const HEAD = 'schema: aidev/workflow@1\nid: thu\n';
const AGENT = '  - id: xem\n    uses: agent\n    with:\n';

describe('Gợi ý khi gõ (F05 R4)', () => {
  it('khoá cấp ngoài: đúng danh sách của schema, bỏ khoá đã có ở trên và ở dưới', () => {
    expect(labels('|')).toEqual(keys(schema.schema));
    expect(labels(`${HEAD}ti|\nsteps:\n  - id: a\n`)).toEqual(keys(schema.schema).filter((k) => !['schema', 'id', 'steps'].includes(k)));
  });

  it('khoá chèn kèm dấu hai chấm, khoá phải có thì ghi rõ; đổi tên khoá đang có thì không thêm dấu', () => {
    expect(at(`${HEAD}|`).find((c) => c.label === 'title')).toEqual({ label: 'title', insert: 'title: ', detail: 'bắt buộc' });
    expect(at(`${HEAD}|`).find((c) => c.label === 'budget')).toEqual({ label: 'budget', insert: 'budget: ' });
    expect(at(`${HEAD}ti|tel: x`).find((c) => c.label === 'title')?.insert).toBe('title');
  });

  it('loại bước lấy từ schema, không có policy', () => {
    const types = labels(`${HEAD}steps:\n  - id: a\n    uses: ch|\n`);
    expect(types).toEqual(Object.keys(schema.steps));
    expect(types).not.toContain('policy');
    expect(labels(`${HEAD}steps:\n- id: a\n  uses: |`)).toEqual(types);
  });

  it('khoá của bước, kể cả ngay sau dấu gạch', () => {
    expect(labels(`${HEAD}steps:\n  - |`)).toEqual(expect.arrayContaining(['id', 'uses', 'with']));
    expect(labels(`${HEAD}steps:\n${AGENT}      role: x\n    on|`)).toEqual(expect.arrayContaining(['on_fail', 'when']));
    expect(labels(`${HEAD}steps:\n${AGENT}      role: x\n    on|`)).not.toContain('uses');
  });

  it('with theo loại của đúng bước, `uses` viết trước hay sau; chưa biết loại thì không gợi ý', () => {
    const agent = keys(schema.steps['agent']);
    expect(labels(`${HEAD}steps:\n  - id: t\n    uses: check\n${AGENT}      |`)).toEqual(agent);
    expect(labels(`${HEAD}steps:\n  - id: a\n    with:\n      |\n    uses: check\n${AGENT}`)).toEqual(keys(schema.steps['check']));
    expect(labels(`${HEAD}steps:\n  - id: a\n    with:\n      |`)).toEqual([]);
    expect(labels(`${HEAD}steps:\n  - id: a\n    uses: chek\n    with:\n      |`)).toEqual([]);
  });

  it('viết trong { }: khoá còn lại và giá trị', () => {
    const step = `${HEAD}steps:\n  - id: a\n    uses: agent\n`;
    expect(labels(`${step}    with: { role: docs, pro|`)).toEqual(keys(schema.steps['agent']).filter((k) => k !== 'role'));
    expect(labels(`${step}    with: { profile: | }`)).toContain('read-only');
    expect(labels(`${HEAD}steps:\n  - { id: a, uses: agent, with: { effort: |`)).toEqual(['low', 'medium', 'high']);
  });

  it('giá trị: enum, đúng / sai, nhánh nhận nhiều kiểu, kiểu tham số', () => {
    expect(labels(`${HEAD}workspace: |`)).toEqual(['worktree', 'none']);
    expect(labels(`${HEAD}steps:\n  - id: a\n    on_fail: |`)).toEqual(['stop', 'continue', 'ignore']);
    expect(labels(`${HEAD}steps:\n  - id: a\n    on_fail:\n      |`)).toEqual(['goto', 'max_attempts', 'feedback']);
    expect(labels(`${HEAD}params:\n  ten:\n    type: |`)).toEqual(['string', 'integer', 'boolean', 'enum', 'list']);
    expect(labels(`${HEAD}params:\n  ten: { required: |`)).toEqual(['true', 'false']);
    expect(labels(`${HEAD}steps:\n  - id: a\n    uses: approval\n    with:\n      show:\n        - |`)).toEqual(expect.arrayContaining(['plan', 'diff']));
  });

  it('vai trò: gốc và tuỳ chỉnh kèm base', () => {
    expect(at(`${HEAD}steps:\n${AGENT}      role: |`)).toEqual([{ label: 'reviewer' }, { label: 'docs', detail: 'assistant' }]);
  });

  it('không gợi ý trong chú thích, khối chữ, ngoặc kép, giữa câu, sát dấu hai chấm', () => {
    for (const text of [`# ti|`, `${HEAD}title: a # t|`, `${HEAD}title: Hai ch|`, `${HEAD}title: "t|`, `${HEAD}workspace:|`, `${HEAD}steps:\n${AGENT}      prompt: |\n`.replace('|', '>') + '        dòng |']) expect(labels(text), text).toEqual([]);
  });
});
