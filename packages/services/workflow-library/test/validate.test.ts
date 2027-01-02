// T-05-20 (F05 R4, R6; AC-05-02, 03, 06, 10): lỗi của bản đang soạn ở đúng dòng, có gợi ý, cùng hàm kiểm với lúc nạp.
import { WORKFLOW_STEP_TYPES, WorkflowValidateOutputSchema, workflowJsonSchemas } from '@aidev/contracts';
import { loadCatalog } from '@aidev/service-workflow-catalog';
import { describe, expect, it } from 'vitest';
import { type Draft, parseWorkflowText, validateDraft } from '../src/index.ts';
import { nearest } from '../src/suggest.ts';

const HEAD = '# Quy trình thử\nschema: aidev/workflow@1\nid: thu\ntitle: Thử\n';
const AGENT = '  - id: xem\n    uses: agent\n    with:\n      role: reviewer\n      profile: read-only\n      prompt: "xem"\n';
const CHECK = '  - id: test\n    uses: check\n    with: { checks: [lint] }\n';
const disk: Record<string, string> = { 'prompts/a.md': 'nội dung', 'prompts/lon.md': 'x'.repeat(64 * 1024 + 1) };

const run = async (yaml: string, prompts?: Draft['prompts']) => {
  const out = await validateDraft({ yaml, prompts }, { promptText: (f) => Promise.resolve(disk[f] ?? null) });
  expect(WorkflowValidateOutputSchema.safeParse(out).error).toBeUndefined();
  return out;
};
const brief = async (yaml: string, prompts?: Draft['prompts']) => (await run(yaml, prompts)).issues.map((i) => [i.line, i.severity, i.code, ...(i.suggestion === undefined ? [] : [i.suggestion])]);

describe('service-workflow-library: workflow.validate (T-05-20)', () => {
  it('bản đúng → không lỗi, có bảng bước như Xem trước (policy tự chèn trước git.pr)', async () => {
    const out = await run(`${HEAD}steps:\n${AGENT}${CHECK}  - id: duyet\n    uses: approval\n    with: { title: Duyệt }\n  - id: pr\n    uses: git.pr\n`);
    expect(out.issues).toEqual([]);
    expect(out.steps?.map((s) => [s.id, s.auto])).toEqual([['xem', false], ['test', false], ['duyet', false], ['policy', true], ['pr', false]]);
  });

  it('file chỉ có một chữ hay một danh sách → lỗi ở dòng 1, không hỏng cả lệnh', async () => {
    for (const yaml of ['x', '- x', '3']) expect((await brief(yaml))[0]?.slice(0, 2), yaml).toEqual([1, 'error']);
  });

  it('AC-05-02: `uses: chek` → lỗi đúng dòng kèm gợi ý `check`; các bước vẫn xem được', async () => {
    const out = await run(`${HEAD}steps:\n${AGENT}\n  # kiểm\n  - id: test\n    uses: chek\n`);
    expect(out.issues).toEqual([{ severity: 'error', code: 'unknown_step_type', path: ['steps', 1, 'uses'], line: 15, column: 5, message: expect.stringContaining('chek') as string, suggestion: 'check' }]);
    expect(out.steps).toHaveLength(2);
    // Bước tự chèn không được đem ra gợi ý.
    expect((await run(`${HEAD}steps:\n${AGENT}  - id: p\n    uses: polici\n`)).issues[0]?.suggestion).toBeUndefined();
  });

  it('AC-05-03: goto tới bước đứng sau → lỗi ở dòng goto; gõ sai tên bước đứng trước → gợi ý', async () => {
    const goto = (to: string) => `${HEAD}steps:\n${AGENT}  - id: test\n    uses: check\n    with: { checks: [lint] }\n    on_fail:\n      goto: ${to}\n      max_attempts: 2\n      feedback: findings\n  - id: sau\n    uses: approval\n    with: { title: Duyệt }\n`;
    expect(await brief(goto('sau'))).toEqual([[16, 'error', 'goto_not_before']]);
    expect(await brief(goto('xme'))).toEqual([[16, 'error', 'goto_not_before', 'xem']]);
  });

  it('trường lạ, thiếu trường, sai giá trị: mỗi lỗi ở dòng của khoá đó, kèm tên trường gần đúng', async () => {
    expect(await brief(`${HEAD}titel: x\nsteps:\n  - id: xem\n    uses: agent\n    whne: a\n    with:\n      role: reviewer\n      profile: doc\n      promt: "xem"\n`)).toEqual([
      [5, 'error', 'unknown_key'], [9, 'error', 'unknown_key', 'when'], [12, 'error', 'schema'], [13, 'error', 'unknown_key', 'prompt'],
    ]);
    expect(await brief(`schema: aidev/workflow@1\nid: thu\nsteps:\n${CHECK}`)).toEqual([[1, 'error', 'schema']]);
    // Kiểu sai đi tới giao diện, để chọn câu mà không đọc `message`.
    const faults = async (yaml: string) => (await run(yaml)).issues.map((i) => i.fault);
    expect(await faults(`schema: aidev/workflow@1\nid: thu\nsteps:\n${CHECK}`)).toEqual([{ kind: 'missing' }]);
    expect(await faults(`${HEAD}steps:\n${AGENT.replace('read-only', 'doc')}`)).toEqual([{ kind: 'not_allowed', allowed: expect.arrayContaining(['read-only']) as string[] }]);
    expect(await faults(`${HEAD}steps:\n${AGENT}      prompt_file: prompts/a.md\n`)).toEqual([{ kind: 'rule', rule: 'prompt_xor_prompt_file' }]);
    expect(await brief(`${HEAD}steps:\n${AGENT}  - id: test\n    uses: check\n    with:\n      chekcs: [lint]\n`)).toContainEqual([15, 'error', 'unknown_key', 'checks']);
  });

  it('template và when: tham chiếu sai có gợi ý, chữ nhiều dòng báo ở dòng của khoá', async () => {
    const yaml = `${HEAD}params:\n  muc-tieu-x: { type: string }\n  ten: { type: string }\nsteps:\n${AGENT}`;
    expect((await brief(yaml))[0]).toEqual([6, 'error', 'schema']);
    const refs = `${HEAD}params:\n  mucTieu: { type: string }\nsteps:\n${AGENT}  - id: sua\n    uses: agent\n    when: steps.xen.status == passed\n    with:\n      role: reviewer\n      profile: read-only\n      prompt: |\n        dòng một\n        {{params.mucTeu}}\n`;
    expect(await brief(refs)).toEqual([[16, 'error', 'step_not_before', 'steps.xem.status'], [20, 'error', 'unknown_param', 'params.mucTieu']]);
  });

  it('F05 R4: lỗi có cột của khoá, tính từ 1 theo ký tự UTF-16; hai lỗi cùng dòng xếp theo cột', async () => {
    const at = async (yaml: string) => (await run(yaml)).issues.map((i) => [i.line, i.column, i.code]);
    expect(await at(`${HEAD}steps:\n  - { id: test, uses: check, with: { "đ🙂": 1, checks: [lint], chekcs: 1 } }\n`)).toEqual([[6, 38, 'unknown_key'], [6, 64, 'unknown_key']]);
    expect(await at(`${HEAD}steps:\r\n  - id: a\r\n   uses: b\r\n`)).toMatchObject([[7, expect.any(Number), 'yaml_syntax']]);
    expect(await at('')).toEqual([[1, 1, 'schema']]);
    expect(await at('a: *khong-co\n')).toEqual([[1, 1, 'yaml_syntax']]);
  });

  it('YAML hỏng → lỗi đúng dòng, không có bảng bước; alias, quá lớn, trống đều ra lỗi chứ không ném', async () => {
    const bad = await run(`${HEAD}steps:\n  - id: a\n   uses: b\n`);
    expect([bad.steps, bad.issues[0]?.code, bad.issues[0]?.line, bad.issues[0]?.message.includes('\n')]).toEqual([null, 'yaml_syntax', 7, false]);
    expect(await brief('')).toEqual([[1, 'error', 'schema']]);
    expect(await brief('a: *khong-co\n')).toEqual([[1, 'error', 'yaml_syntax']]);
    expect(await brief(`${HEAD}steps:\n  - id: a\n    uses: check\n    with: &w { x: *w }\n`)).toEqual([[1, 'error', 'too_deep']]);
    expect((await brief(`${HEAD}steps:\n${AGENT}# ${'x'.repeat(64 * 1024)}\n`)).map((i) => i[2])).toContain('file_too_large');
    expect(await brief('schema: aidev/workflow@9\n')).toEqual([[1, 'error', 'unsupported_major']]);
  });

  it('AC-05-10: prompt_file không có → lỗi đúng dòng; có trên đĩa hoặc đang soạn (khác hoa thường) → hợp lệ; quá lớn → lỗi', async () => {
    const yaml = (f: string) => `${HEAD}steps:\n  - id: xem\n    uses: agent\n    with:\n      role: reviewer\n      profile: read-only\n      prompt_file: ${f}\n`;
    expect(await brief(yaml('prompts/khong-co.md'))).toEqual([[11, 'error', 'prompt_not_found']]);
    expect(await brief(yaml('prompts/a.md'))).toEqual([]);
    expect(await brief(yaml('prompts/moi.md'), [{ path: 'prompts/Moi.md', text: 'x' }])).toEqual([]);
    expect(await brief(yaml('prompts/lon.md'))).toEqual([[11, 'error', 'prompt_too_large']]);
    // Bản đang soạn thắng bản trên đĩa.
    expect(await brief(yaml('prompts/a.md'), [{ path: 'prompts/a.md', text: 'x'.repeat(64 * 1024 + 1) }])).toEqual([[11, 'error', 'prompt_too_large']]);
  });

  it('T-07-02: criteria_file của bước review kiểm như prompt_file, lỗi ở đúng dòng của nó', async () => {
    const yaml = (f: string) => `${HEAD}steps:\n${AGENT}  - id: soat\n    uses: review\n    with:\n      criteria_file: ${f}\n`;
    // Loại bước `review` chưa đăng ký nên còn lỗi `unknown_step_type`; ở đây chỉ xét lỗi về file.
    const fileErrors = async (f: string, prompts?: Draft['prompts']) => (await run(yaml(f), prompts)).issues.filter((i) => i.path?.at(-1) === 'criteria_file');
    expect(await fileErrors('prompts/khong-co.md')).toMatchObject([{ line: 15, severity: 'error', code: 'prompt_not_found', path: ['steps', 1, 'with', 'criteria_file'] }]);
    expect(await fileErrors('prompts/lon.md')).toMatchObject([{ line: 15, code: 'prompt_too_large' }]);
    expect(await fileErrors('prompts/a.md')).toEqual([]);
    expect(await fileErrors('prompts/moi.md', [{ path: 'prompts/moi.md', text: 'x' }])).toEqual([]);
  });

  it('các file prompt cộng lại quá trần → lỗi ở bước làm vượt', async () => {
    const step = (i: number) => `  - id: b${i}\n    uses: agent\n    with: { role: reviewer, profile: read-only, prompt_file: p${i}.md }\n`;
    const n = [1, 2, 3, 4, 5];
    expect(await brief(`${HEAD}steps:\n${n.map(step).join('')}`, n.map((i) => ({ path: `p${i}.md`, text: 'x'.repeat(60 * 1024) })))).toEqual([[20, 'error', 'prompts_too_large']]);
  });

  it('lưu ý không chặn (PR không có người duyệt, nhãn decide lạ) là cảnh báo, đứng sau lỗi', async () => {
    expect(await brief(`${HEAD}steps:\n${CHECK}  - id: pr\n    uses: git.pr\n`)).toEqual([[10, 'warning', 'pr_without_approval']]);
  });

  it('AC-05-35: `pattern` sai cú pháp → lỗi ở đúng dòng của nó, vẫn trả khai báo tham số', async () => {
    const yaml = `${HEAD}params:\n  phieu:\n    type: string\n    required: true\n    pattern: '^KH-([0-9]+$'\nsteps:\n${AGENT}`;
    const r = await run(yaml);
    const line = yaml.split('\n').findIndex((l) => l.includes('pattern:')) + 1;
    expect(r.issues.map((i) => [i.line, i.severity, i.code])).toEqual([[line, 'error', 'bad_pattern']]);
    expect(r.params).toHaveProperty('phieu.pattern', '^KH-([0-9]+$');
  });

  it('AC-05-06: cùng một file, lúc nạp và lúc kiểm cho cùng tập lỗi', async () => {
    const files = [
      `${HEAD}steps:\n${AGENT}`, `${HEAD}steps:\n${AGENT}  - id: test\n    uses: chek\n`, `${HEAD}policy: x\nsteps:\n${AGENT}`,
      `${HEAD.replace('id: thu', 'id: chat')}steps:\n${AGENT}`, `${HEAD}steps:\n${AGENT}  - id: pr\n    uses: git.pr\n`,
      `${HEAD}workspace: none\nsteps:\n${AGENT.replace('reviewer', 'implementer').replace('read-only', 'workspace-write')}`, `${HEAD}steps: []\n`,
    ];
    for (const yaml of files) {
      const file = parseWorkflowText('workflows/thu.yaml', yaml);
      if (!('data' in file)) throw new Error('YAML phải đọc được');
      const loaded: string[] = [];
      loadCatalog([file], (_f, _m, { rejected }) => loaded.push(...Object.entries(rejected?.fieldErrors ?? { '(chưa qua schema)': 'schema' }).map(([at, code]) => `${at} ${code}`)), undefined, 'user');
      const checked = (await run(yaml)).issues.filter((i) => i.severity === 'error').map((i) => (i.code === 'schema' || i.code === 'limit' ? '(chưa qua schema) schema' : `${i.path.join('.')} ${i.code}`));
      expect([...checked].sort(), yaml).toEqual([...loaded].sort());
    }
  });
});

describe('kiểm theo nguồn, tham số và nhãn (T-05-37)', () => {
  const DECIDE = (id: string, question: string) => `  - id: ${id}\n    uses: decide\n    with: { state: x, question: ${question}, on_uncertain: human }\n`;
  const ports = { promptText: () => Promise.resolve(null) };

  it('F05 §6: source vắng → y như `user`; `built-in` chỉ bỏ hai luật riêng của file người dùng, lỗi khác vẫn báo; `project` như `user`', async () => {
    const chat = `schema: aidev/workflow@1\nid: chat\ntitle: C\npolicy: nghiem\nsteps:\n${AGENT}`;
    const codes = async (yaml: string, source?: Draft['source']) => (await validateDraft({ yaml, source }, ports)).issues.map((i) => i.code);
    expect(await codes(chat)).toEqual(['reserved_id', 'policy_unsupported']);
    expect([await codes(chat, 'built-in'), await codes(chat, 'project')]).toEqual([[], ['reserved_id', 'policy_unsupported']]);
    expect(await codes(chat.replace('uses: agent', 'uses: agnt'), 'built-in')).toEqual(['unknown_step_type']);
    for (const yaml of [chat, `${HEAD}steps:\n${AGENT}${CHECK}`, `${HEAD}titel: x\nsteps:\n${AGENT}`, 'a: [', '']) {
      expect(await validateDraft({ yaml }, ports)).toEqual(await validateDraft({ yaml, source: 'user' }, ports));
    }
  });

  it('F05 §6: trả tham số và nhãn theo thứ tự tác giả viết, kể cả khi còn lỗi khác; bước decide sai thì không có mục đó', async () => {
    const choice = '{ type: choice, instructions: "x", options: { sau: a, dau: b } }';
    const yaml = `${HEAD}params: { nhanh: { type: boolean, default: true } }\nsteps:\n${DECIDE('loai', choice)}${DECIDE('co', '{ type: noul, instructions: "x" }')}${DECIDE('hong', '{ type: choice, instructions: "x", options: { mot: a } }')}`;
    const out = await run(yaml);
    expect(out.issues.some((i) => i.severity === 'error')).toBe(true);
    expect(out.params).toEqual({ nhanh: { type: 'boolean', default: true } });
    expect(out.labels).toEqual({ loai: ['sau', 'dau', 'other'], co: ['yes', 'no'] });
    expect(await run(`${HEAD}steps:\n${AGENT}`)).toMatchObject({ params: {}, labels: {} });
    expect(Object.keys(await run('a: ['))).toEqual(['issues', 'steps']);
  });
});

describe('gợi ý tên và JSON Schema (T-05-20)', () => {
  it('nearest: gõ nhầm, đảo chữ, khác hoa thường; xa quá hoặc dài quá thì không gợi ý', () => {
    const names = ['check', 'approval', 'git.pr', 'agent'];
    expect(['chek', 'cehck', 'Check', 'aproval', 'git.rp', 'xyz', 'check', 'x'.repeat(5000)].map((n) => nearest(n, names))).toEqual(['check', 'check', 'check', 'approval', 'git.pr', undefined, undefined, undefined]);
  });

  it('workflow.schema: mỗi loại bước khai được có schema `with`, không có `policy`; sinh một lần', () => {
    const s = workflowJsonSchemas();
    expect(Object.keys(s.steps).sort()).toEqual(WORKFLOW_STEP_TYPES.filter((t) => t !== 'policy').sort());
    expect(s.schema).toMatchObject({ type: 'object', properties: { steps: { type: 'array' }, title: { type: 'string' } } });
    expect(s.steps['agent']).toMatchObject({ properties: { prompt_file: {}, role: {} } });
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    expect(workflowJsonSchemas()).toBe(s);
  });
});
