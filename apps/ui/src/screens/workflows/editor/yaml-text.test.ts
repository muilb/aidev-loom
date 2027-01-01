// T-05-28: sửa đúng dòng của YAML khi nhân bản (F05 R2), không parse rồi ghi lại.
import { describe, expect, it } from 'vitest';
import { copyOf, nextId } from './copy.ts';
import { movePrompts, promptRefs, readField, withField } from './yaml-text.ts';

const YAML = '# đầu file\r\nschema: aidev/workflow@1\r\nid: implement   # tên\r\ntitle: "Thực hiện: một \\"thay đổi\\""\r\nsteps:\r\n  - id: plan\r\n    title: x\r\n    with: { role: a, prompt_file: prompts/plan.md }\r\n  # prompt_file: prompts/plan.md\r\n  - id: code\r\n    with:\r\n      prompt_file: \'prompts/sub/Code.md\' # sửa code\r\n';

describe('Đọc và thay một trường ở cấp ngoài cùng', () => {
  it('F05 R2: chỉ đổi giá trị; chú thích, CRLF và trường trùng tên ở bước giữ nguyên', () => {
    expect([readField(YAML, 'id'), readField(YAML, 'title'), readField(YAML, 'description')]).toEqual(['implement', 'Thực hiện: một "thay đổi"', null]);
    expect(withField(YAML, 'id', 'implement-2')).toBe(YAML.replace('id: implement ', 'id: implement-2 '));
    expect(withField(YAML, 'title', 'Của tôi')).toBe(YAML.replace(/title: ".*"/, 'title: Của tôi'));
    expect(withField(YAML, 'description', 'x')).toBeNull();
  });

  it('F05 R2: chữ mà YAML hiểu khác đi thì để trong ngoặc kép', () => {
    for (const [value, out] of [['a: b', '"a: b"'], ['# x', '"# x"'], ['true', '"true"'], ['12', '"12"'], ['（マイ）', '"（マイ）"'], ['Bản (của tôi)', 'Bản (của tôi)']] as const) {
      expect(withField('title: cũ\n', 'title', value)).toBe(`title: ${out}\n`);
    }
  });

  it('giá trị nhiều dòng, khối `|`, khoá trong ngoặc, giá trị trống', () => {
    expect(withField('title: >-\n  một\n\n  # hai\nid: a1\n', 'title', 'X')).toBe('title: X\nid: a1\n');
    expect(withField('title: một\n  hai\n  # chú thích\nid: a1\n', 'title', 'X')).toBe('title: X\n  # chú thích\nid: a1\n');
    expect(withField("'title': 'it''s'\n", 'title', 'X')).toBe("'title': X\n");
    expect(withField('id:\ntitle: a\n', 'id', 'b1')).toBe('id: b1\ntitle: a\n');
    expect(readField('title: |\n  a\n', 'title')).toBeNull();
  });

  it('T-05-65: neo, thẻ kiểu và giá trị viết xuống dòng: đọc đúng như YAML, thay thì giữ neo', () => {
    const cases = [
      ['id: &wf implement # tên\n', 'id: &wf b1 # tên\n'], ['id: !!str &wf "implement"\n', 'id: !!str &wf b1\n'], ['id:\n  implement\ntitle: a\n', 'id: b1\ntitle: a\n'],
      ['id: &wf\r\n  implement\r\ntitle: a\r\n', 'id: &wf b1\r\ntitle: a\r\n'], ['id: >-\n  implement\ntitle: a\n', 'id: b1\ntitle: a\n'],
    ] as const;
    for (const [yaml, out] of cases) expect([readField(yaml, 'id'), withField(yaml, 'id', 'b1')]).toEqual(['implement', out]);
    expect(readField('title: Sửa lỗi\n  kho\nid: a1\n', 'title')).toBe('Sửa lỗi kho');
  });

  it('T-05-63: giá trị trong ngoặc viết ở dòng dưới: đọc không kèm ngoặc, thay đúng chỗ đó', () => {
    const cases = [
      ['id:\n  "implement"\ntitle: a\n', 'id:\n  b1\ntitle: a\n'], ["id:\r\n\r\n    'implement' # tên\r\ntitle: a\r\n", 'id:\r\n\r\n    b1 # tên\r\ntitle: a\r\n'],
      ['id: &wf\n  "implement"\n', 'id: &wf\n  b1\n'], ['id:\n  !!str "implement"\n', 'id:\n  !!str b1\n'],
    ] as const;
    for (const [yaml, out] of cases) expect([readField(yaml, 'id'), withField(yaml, 'id', 'b1')]).toEqual(['implement', out]);
    // Dòng dưới không thụt vào là việc khác, không phải giá trị.
    expect(readField('id:\n"title": a\n', 'id')).toBeNull();
    expect([readField('id: *wf\n', 'id'), readField('title: >-\n  a\n\n  b\n', 'title')]).toEqual([null, null]);
  });
});

describe('File prompt', () => {
  it('đọc đường dẫn ở dạng khối và dạng { }, bỏ dòng chú thích', () => {
    expect(promptRefs(YAML)).toEqual(['prompts/plan.md', 'prompts/sub/Code.md']);
    expect(promptRefs('x: { prompt_file: "a b.md", role: y }\ny: {role: z, prompt_file: c.md}\nprompt_file: d.md')).toEqual(['a b.md', 'c.md', 'd.md']);
  });

  it('T-07-02: criteria_file của bước review là file đi cùng như prompt_file; trường tên gần giống thì không', () => {
    const yaml = 'a: { prompt_file: prompts/p.md }\nb: { reviewers: [], criteria_file: "prompts/c.md" }\nmy_criteria_file: x.md\n';
    expect(promptRefs(yaml)).toEqual(['prompts/p.md', 'prompts/c.md']);
    const prompts = [{ path: 'prompts/p.md', text: 'P' }, { path: 'prompts/c.md', text: 'C' }];
    const out = movePrompts({ yaml, prompts }, 'prompts/moi');
    expect(out.prompts.map((p) => p.path)).toEqual(['prompts/moi/p.md', 'prompts/moi/c.md']);
    expect(out.yaml).toBe(yaml.replace('prompts/p.md', 'prompts/moi/p.md').replace('prompts/c.md', 'prompts/moi/c.md'));
  });

  it('F05 R2: dời prompt sang thư mục riêng, YAML và danh sách prompt đi cùng nhau, giữ kiểu ngoặc và thư mục con', () => {
    const prompts = [{ path: 'prompts/plan.md', text: 'P' }, { path: 'prompts/sub/code.md', text: 'C' }];
    const out = movePrompts({ yaml: YAML, prompts }, 'prompts/moi');
    expect(out.prompts).toEqual([{ path: 'prompts/moi/plan.md', text: 'P' }, { path: 'prompts/moi/sub/code.md', text: 'C' }]);
    expect(out.yaml).toBe(YAML.replace('a, prompt_file: prompts/plan.md', 'a, prompt_file: prompts/moi/plan.md').replace("'prompts/sub/Code.md'", "'prompts/moi/sub/code.md'"));
    // Không thấy dòng trỏ tới: để yên cả hai bên, không làm mất liên kết.
    expect(movePrompts({ yaml: 'steps: []\n', prompts }, 'prompts/moi')).toEqual({ yaml: 'steps: []\n', prompts });
  });
});

describe('Bản sao', () => {
  const text = { yaml: 'id: implement\ntitle: Gốc\nprompt_file: prompts/implement/a.md\n', prompts: [{ path: 'prompts/implement/a.md', text: 'A' }] };
  const copy = (over: Partial<Parameters<typeof copyOf>[0]> = {}) => copyOf({ text, id: 'implement', title: (n) => (n === 1 ? 'Mới' : `Mới ${n}`), titles: new Set(), ids: new Set(['implement']), prompts: [], ...over });

  it('F05 R2: id kế tiếp chưa ai dùng, không quá 40 ký tự', () => {
    expect(nextId('implement', new Set(['implement']))).toBe('implement-2');
    expect(nextId('implement-2', new Set(['implement-2', 'implement-3']))).toBe('implement-4');
    expect(nextId('a'.repeat(40), new Set())).toBe(`${'a'.repeat(38)}-2`);
  });

  it('F05 R2: prompt không trùng file đã có của workflow khác; không có dòng id thì không sao được', () => {
    expect(copy()).toEqual({ id: 'implement-2', yaml: 'id: implement-2\ntitle: Mới\nprompt_file: prompts/implement-2/a.md\n', prompts: [{ path: 'prompts/implement-2/a.md', text: 'A' }] });
    expect(copy({ prompts: ['Prompts/Implement-2/x.md'] })?.prompts[0]?.path).toBe('prompts/implement-2-2/a.md');
    expect(copy({ text: { ...text, yaml: '{ "id": "implement" }' } })).toBeNull();
  });

  it('T-05-65: id viết theo cách không đọc được thì bản sao vẫn có id hợp lệ', () => {
    expect(copy({ id: '', text: { ...text, yaml: text.yaml.replace('id: implement', 'id: *wf') } })).toMatchObject({ id: 'workflow-2', yaml: expect.stringContaining('id: workflow-2\n') });
  });

  it('F05 R2 (T-05-63): tiêu đề đã có thì đánh số kế tiếp; dài quá thì giữ tiêu đề cũ', () => {
    const title = (yaml = '') => readField(yaml, 'title');
    expect(title(copy({ titles: new Set(['Mới', 'Mới 2']) })?.yaml)).toBe('Mới 3');
    expect(title(copy({ title: () => 'x'.repeat(201) })?.yaml)).toBe('Gốc');
  });

  it('F05 R4: đã tự đổi id sang tên chưa ai dùng thì giữ id và tiêu đề đó', () => {
    const typed = { ...text, yaml: text.yaml.replace('id: implement', 'id: cua-toi') };
    expect(copy({ text: typed })).toMatchObject({ id: 'cua-toi', yaml: expect.stringContaining('title: Gốc') });
    expect(copy({ text: typed, ids: new Set(['cua-toi']) })?.id).toBe('implement-2');
  });
});
