import { describe, expect, it } from 'vitest';
import { WorkflowSchema, defaultSessionTitle, mainParamText, splitList, validateSessionInput, type Workflow } from '../src/index.ts';
import { CHAT_LIKE_WORKFLOW, NO_REQUEST_WORKFLOW, PARAMS_WORKFLOW, SESSION_INPUT_CASES } from '@aidev/contracts/testing';

describe('validateSessionInput — bộ case dùng chung (AC-02-08)', () => {
  for (const c of SESSION_INPUT_CASES) {
    it(c.name, () => {
      expect(validateSessionInput(c.workflow, c.input)).toEqual(c.expected);
    });
  }

  it('AC-02-08: không đổi input; mặc định list được sao chép', () => {
    const wf: Workflow = { ...PARAMS_WORKFLOW, params: { items: { type: 'list', default: ['x'] } } };
    const input = { params: {} };
    const r = validateSessionInput(wf, input);
    expect(r).toEqual({ ok: true, value: { request: null, params: { items: ['x'] } } });
    if (r.ok) (r.value.params['items'] as string[]).push('y');
    expect(wf.params?.['items']).toEqual({ type: 'list', default: ['x'] });
    expect(input).toEqual({ params: {} });
  });

  it('pattern hỏng trong khai báo → lỗi pattern (không ném)', () => {
    const wf: Workflow = { ...PARAMS_WORKFLOW, params: { t: { type: 'string', pattern: '([' } } };
    expect(validateSessionInput(wf, { params: { t: 'a' } })).toEqual({ ok: false, code: 'validation_failed', fieldErrors: { 'params.t': 'pattern' } });
  });

  it('optional: yêu cầu trống → null; key prototype không phải tham số', () => {
    const wf: Workflow = { ...CHAT_LIKE_WORKFLOW, input: { request: 'optional' } };
    expect(validateSessionInput(wf, { request: '' })).toEqual({ ok: true, value: { request: null, params: {} } });
    expect(validateSessionInput(wf, { params: JSON.parse('{"__proto__": 1}') as unknown })).toMatchObject({ ok: false, code: 'invalid_input' });
    expect(validateSessionInput({ ...wf, input: undefined }, { params: { toString: 'x' } })).toMatchObject({ ok: false, code: 'invalid_input' });
  });

  it('splitList bỏ phần tử rỗng', () => {
    expect(splitList(' a ,, b\n\nc ,')).toEqual(['a', 'b', 'c']);
  });
});

describe('tiêu đề mặc định (F02 R9, F04 R8)', () => {
  const chat = { title: 'Chat' };
  it('dòng đầu không trống của yêu cầu, cắt 60 ký tự', () => {
    expect(defaultSessionTitle(chat, '\n  Thêm validate email  \nchi tiết')).toBe('Thêm validate email');
    const long = 'Giải thích '.repeat(10);
    expect(Array.from(defaultSessionTitle(chat, long))).toHaveLength(Array.from(long.slice(0, 60).trim()).length);
    expect(Array.from(defaultSessionTitle(chat, '日本語'.repeat(30))).length).toBe(60);
    expect(defaultSessionTitle(PARAMS_WORKFLOW, 'Sửa ngay', { ticket: 'ABC-1' })).toBe('Sửa ngay');
  });

  it('không có yêu cầu → "<tiêu đề workflow> — <tham số chính>" (tham số required đầu tiên)', () => {
    expect(defaultSessionTitle(PARAMS_WORKFLOW, null, { items: ['a'], ticket: 'ABC-123' })).toBe('Sửa lỗi theo ticket — ABC-123');
  });

  it('không có tham số required có giá trị → tham số đầu tiên đang có giá trị; list nối ", "', () => {
    const wf: Workflow = {
      ...PARAMS_WORKFLOW,
      params: { note: { type: 'string' }, items: { type: 'list' }, flag: { type: 'boolean' } },
    };
    expect(defaultSessionTitle(wf, '', { items: ['auth', 'billing', 'report'], flag: true })).toBe('Sửa lỗi theo ticket — auth, billing, report');
    expect(defaultSessionTitle(wf, '', { note: '  ', flag: false })).toBe('Sửa lỗi theo ticket — false');
    expect(mainParamText(wf.params, { items: ['  '] })).toBeNull();
  });

  it('không tham số nào có giá trị → chỉ tiêu đề workflow; kết quả cắt 60 ký tự', () => {
    expect(defaultSessionTitle({ title: 'Báo cáo hằng ngày' }, null)).toBe('Báo cáo hằng ngày');
    expect(defaultSessionTitle(PARAMS_WORKFLOW, '   \n ', { ticket: '' })).toBe('Sửa lỗi theo ticket');
    const t = defaultSessionTitle(PARAMS_WORKFLOW, null, { ticket: `ABC-${'9'.repeat(80)}` });
    expect(Array.from(t)).toHaveLength(60);
    expect(t.startsWith('Sửa lỗi theo ticket — ABC-')).toBe(true);
  });

  it('INV-12: che khoá trước khi cắt, kể cả khoá nằm vắt qua ký tự thứ 60', () => {
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const key = `ghp_${'a1B2'.repeat(9)}`;
    for (const at of [0, 30, 45, 55]) {
      const before = 'x'.repeat(at);
      expect(defaultSessionTitle(CHAT_LIKE_WORKFLOW, `${before} ${key} hết hạn`), String(at)).toBe(Array.from(`${before} [REDACTED] hết hạn`.trim()).slice(0, 60).join('').trim());
      expect(defaultSessionTitle({ title: before, params: { t: { type: 'string' } } }, null, { t: key }), String(at)).not.toContain('ghp_');
    }
    expect(defaultSessionTitle(CHAT_LIKE_WORKFLOW, 'password=mật-khẩu-rất-dài-của-tôi đã đổi')).toBe('password=[REDACTED] đã đổi');
  });
});

describe('WorkflowSchema — tập con Phase 1 (02 §3, F04 plan §1)', () => {
  it('workflow mẫu của bộ case hợp lệ', () => {
    for (const w of [CHAT_LIKE_WORKFLOW, NO_REQUEST_WORKFLOW, PARAMS_WORKFLOW]) expect(WorkflowSchema.safeParse(w).success).toBe(true);
  });

  it('trường lạ / thiếu schema → lỗi (02 §3.9b)', () => {
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, color: 'red' }).success).toBe(false);
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, schema: 'aidev/workflow@2' }).success).toBe(false);
    const step = CHAT_LIKE_WORKFLOW.steps[0];
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, steps: [{ ...step, with: { ...step?.with, temperature: 1 } }] }).success).toBe(false);
  });

  it('đúng một trong prompt / prompt_file; id bước không trùng; ≤ 30 bước; ≤ 20 tham số', () => {
    const step = CHAT_LIKE_WORKFLOW.steps[0] as Workflow['steps'][number];
    const both = { ...step, with: { ...step.with, prompt_file: 'p.md' } };
    const none = { ...step, with: { role: 'assistant', profile: 'chat' } };
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, steps: [both] }).success).toBe(false);
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, steps: [none] }).success).toBe(false);
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, steps: [step, step] }).success).toBe(false);
    const many = Array.from({ length: 31 }, (_, i) => ({ ...step, id: `s${i}` }));
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, steps: many }).success).toBe(false);
    const params = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`p${i}`, { type: 'boolean' }]));
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, params }).success).toBe(false);
  });

  it('agent của bước: "provider/model", AgentRef hoặc chuỗi', () => {
    const step = CHAT_LIKE_WORKFLOW.steps[0] as Workflow['steps'][number];
    for (const agent of ['claude/opus', { provider: 'claude', model: 'opus' }, ['claude/opus', { provider: 'claude', model: 'sonnet' }]]) {
      expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, steps: [{ ...step, with: { ...step.with, agent } }] }).success).toBe(true);
    }
    expect(WorkflowSchema.safeParse({ ...CHAT_LIKE_WORKFLOW, steps: [{ ...step, with: { ...step.with, agent: 'opus' } }] }).success).toBe(false);
  });
});
