// T-06-70 (02 §7.2): vai trò nào được phép thiếu agent lúc tạo session, chỉ theo `when` và `on_fail` sẵn có.
import { describe, expect, it } from 'vitest';
import { optionalAgents, stepAgentNeed, WorkflowSchema } from '../src/index.ts';

const step = (id: string, role: string, more: object = {}) => ({ id, uses: 'agent', with: { role, profile: 'none', prompt: 'x' }, ...more });
const flow = (...steps: object[]) => WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'rieng', title: 'Riêng', workspace: 'none', input: { request: 'optional' }, steps });
const optional = (params: Record<string, unknown>, ...steps: object[]) => [...optionalAgents(flow(...steps), params)];
const IGNORE = { on_fail: 'ignore' };

describe('optionalAgents', () => {
  it.each<[string, object, Record<string, unknown>, string]>([
    ['không khai gì', {}, {}, 'required'],
    ['công tắc tắt', { when: 'params.x' }, { x: false }, 'off'],
    ['công tắc bật', { when: 'params.x' }, { x: true }, 'required'],
    ['tham số không có giá trị', { when: 'params.x' }, {}, 'off'],
    ['not', { when: 'not params.x' }, { x: true }, 'off'],
    ['so sánh sai', { when: 'params.muc == cao' }, { muc: 'thap' }, 'off'],
    ['so sánh đúng', { when: 'params.muc == cao' }, { muc: 'cao' }, 'required'],
    ['đọc bước trước: chưa biết chắc', { when: 'steps.a.status == failed' }, {}, 'required'],
    ['đọc thông tin session: chưa biết chắc', { when: 'session.khong_co' }, {}, 'required'],
    ['ignore', IGNORE, {}, 'ignored'],
    ['ignore mà công tắc tắt', { ...IGNORE, when: 'params.x' }, { x: false }, 'off'],
    ['continue', { on_fail: 'continue' }, {}, 'required'],
  ])('%s', (_n, more, params, need) => {
    const w = flow(step('a', 'planner'), step('b', 'assistant', more));
    expect(w.steps.slice(1).map((s) => stepAgentNeed(s, params))).toEqual([need]);
    expect([...optionalAgents(w, params)]).toEqual(need === 'required' ? [] : ['assistant']);
  });

  it('một vai trò ở nhiều bước: chỉ một bước bắt buộc là đủ để bắt buộc, bất kể thứ tự', () => {
    expect(optional({}, step('a', 'assistant', IGNORE), step('b', 'assistant'))).toEqual([]);
    expect(optional({}, step('a', 'assistant'), step('b', 'assistant', IGNORE))).toEqual([]);
    expect(optional({ x: false }, step('a', 'assistant', IGNORE), step('b', 'assistant', { when: 'params.x' }))).toEqual(['assistant']);
  });

  it('bước review: từng reviewer một khoá, kể cả reviewer mặc định; cùng vai trò ở bước khác không ảnh hưởng', () => {
    const review = (id: string, w: object, more: object = {}) => ({ id, uses: 'review', with: w, ...more });
    const off = { when: 'params.soat' };
    expect(optional({ soat: false }, review('r', { reviewers: [{}, { role: 'sec' }] }, off), review('m', {}, off), step('a', 'reviewer'))).toEqual(['r#1', 'r#2', 'm#1']);
    expect(optional({ soat: true }, review('r', {}, off))).toEqual([]);
  });
});
