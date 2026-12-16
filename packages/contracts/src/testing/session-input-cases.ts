// Bộ case dùng chung cho `validateSessionInput` (AC-02-08): test của contracts (T-02-01), UI hộp thoại Session mới
// (T-02-03) và `aidev-cli run` (T-02-04) chạy CÙNG bộ này để chứng minh cùng kết quả. Import: `@aidev/contracts/testing`.
import type { SessionInputRaw, SessionInputResult } from '../session-input.ts';
import type { Workflow } from '../workflow.ts';

const agentStep = { id: 'main', uses: 'agent', with: { role: 'assistant', profile: 'chat', prompt: '{{session.request}}' } } as const;

/** Giống `workflows/chat.yaml` built-in (F04 R1): một bước agent tương tác, yêu cầu bắt buộc. */
export const CHAT_LIKE_WORKFLOW: Workflow = {
  schema: 'aidev/workflow@1',
  id: 'chat',
  title: 'Chat',
  input: { request: 'required' },
  steps: [{ ...agentStep, id: 'chat', loop: 'input' }],
};

/** Workflow không nhận yêu cầu (`input.request: none`, AC-02-04). */
export const NO_REQUEST_WORKFLOW: Workflow = {
  schema: 'aidev/workflow@1',
  id: 'daily-report',
  title: 'Báo cáo hằng ngày',
  input: { request: 'none' },
  steps: [agentStep],
};

/** Tham số có pattern (AC-02-02) và đủ các kiểu 02 §3.4. */
export const PARAMS_WORKFLOW: Workflow = {
  schema: 'aidev/workflow@1',
  id: 'fix-ticket',
  title: 'Sửa lỗi theo ticket',
  params: {
    ticket: { type: 'string', required: true, pattern: '^[A-Z]+-[0-9]+$', label: 'Mã ticket' },
    items: { type: 'list', items: 'string' },
    maxFiles: { type: 'integer', default: 10 },
    approvePlan: { type: 'boolean', default: false },
    level: { type: 'enum', values: ['low', 'high'], default: 'low' },
  },
  steps: [agentStep],
};

/**
 * Workflow test `fix-ticket` của AC-02-02 (`ticket`, `pattern: ^[A-Z]+-[0-9]+$`): dùng chung cho test engine (kịch bản
 * `session.create`), UI (engine giả) và CLI. Không có workspace nên lỗi tham số không bị cổng `project_required` che.
 */
export const FIX_TICKET_WORKFLOW: Workflow = PARAMS_WORKFLOW;

export interface SessionInputCase {
  /** Tên test — chứa AC liên quan để trace-check thấy ở mọi nơi chạy bộ case. */
  name: string;
  workflow: Workflow;
  input: SessionInputRaw;
  expected: SessionInputResult;
}

const defaults = { maxFiles: 10, approvePlan: false, level: 'low' } as const;

export const SESSION_INPUT_CASES: readonly SessionInputCase[] = [
  {
    name: 'AC-02-04: input.request required, yêu cầu trống → lỗi request required',
    workflow: CHAT_LIKE_WORKFLOW,
    input: { request: '   ' },
    expected: { ok: false, code: 'validation_failed', fieldErrors: { request: 'required' } },
  },
  {
    name: 'AC-02-04: input.request required, có yêu cầu → hợp lệ',
    workflow: CHAT_LIKE_WORKFLOW,
    input: { request: 'giải thích luồng đăng nhập' },
    expected: { ok: true, value: { request: 'giải thích luồng đăng nhập', params: {} } },
  },
  {
    name: 'AC-02-04: input.request none, không gửi yêu cầu → hợp lệ, request null',
    workflow: NO_REQUEST_WORKFLOW,
    input: {},
    expected: { ok: true, value: { request: null, params: {} } },
  },
  {
    name: 'AC-02-04: input.request none mà vẫn gửi yêu cầu → not_allowed',
    workflow: NO_REQUEST_WORKFLOW,
    input: { request: 'x' },
    expected: { ok: false, code: 'validation_failed', fieldErrors: { request: 'not_allowed' } },
  },
  {
    name: 'AC-02-07: key tham số không khai báo → invalid_input',
    workflow: CHAT_LIKE_WORKFLOW,
    input: { request: 'hỏi', params: { model: 'opus' } },
    expected: { ok: false, code: 'invalid_input', fieldErrors: { 'params.model': 'unknown' } },
  },
  {
    name: 'AC-02-07: key lạ cùng lỗi khác vẫn là invalid_input, đủ mọi lỗi',
    workflow: PARAMS_WORKFLOW,
    input: { params: { ticket: 'abc', extra: '1' } },
    expected: { ok: false, code: 'invalid_input', fieldErrors: { 'params.extra': 'unknown', 'params.ticket': 'pattern' } },
  },
  {
    name: 'AC-02-02: pattern ^[A-Z]+-[0-9]+$, nhập abc → lỗi tại ticket',
    workflow: PARAMS_WORKFLOW,
    input: { params: { ticket: 'abc' } },
    expected: { ok: false, code: 'validation_failed', fieldErrors: { 'params.ticket': 'pattern' } },
  },
  {
    name: 'AC-02-08: thiếu tham số bắt buộc → required; mặc định không che lỗi',
    workflow: PARAMS_WORKFLOW,
    input: { params: { ticket: '' } },
    expected: { ok: false, code: 'validation_failed', fieldErrors: { 'params.ticket': 'required' } },
  },
  {
    name: 'AC-02-03: list dán "auth, billing" + xuống dòng + "report" → 3 phần tử',
    workflow: PARAMS_WORKFLOW,
    input: { params: { ticket: 'ABC-123', items: 'auth, billing\r\nreport' } },
    expected: { ok: true, value: { request: null, params: { ticket: 'ABC-123', items: ['auth', 'billing', 'report'], ...defaults } } },
  },
  {
    name: 'AC-02-08: chuỗi từ CLI (--param) đổi kiểu giống giá trị có kiểu từ form',
    workflow: PARAMS_WORKFLOW,
    input: { params: { ticket: 'ABC-1', maxFiles: '25', approvePlan: 'true', level: 'high', items: ['a', ' b '] } },
    expected: { ok: true, value: { request: null, params: { ticket: 'ABC-1', maxFiles: 25, approvePlan: true, level: 'high', items: ['a', 'b'] } } },
  },
  {
    name: 'AC-02-08: giá trị có kiểu (form) cho cùng kết quả với chuỗi (CLI)',
    workflow: PARAMS_WORKFLOW,
    input: { params: { ticket: 'ABC-1', maxFiles: 25, approvePlan: true, level: 'high', items: 'a,b' } },
    expected: { ok: true, value: { request: null, params: { ticket: 'ABC-1', maxFiles: 25, approvePlan: true, level: 'high', items: ['a', 'b'] } } },
  },
  {
    name: 'AC-02-08: sai kiểu integer / boolean / enum → lỗi tại từng trường',
    workflow: PARAMS_WORKFLOW,
    input: { params: { ticket: 'ABC-1', maxFiles: '2.5', approvePlan: 'yes', level: 'mid' } },
    expected: {
      ok: false,
      code: 'validation_failed',
      fieldErrors: { 'params.maxFiles': 'type', 'params.approvePlan': 'type', 'params.level': 'enum' },
    },
  },
  {
    name: 'AC-02-08: yêu cầu quá 20 000 ký tự → too_long',
    workflow: CHAT_LIKE_WORKFLOW,
    input: { request: 'x'.repeat(20_001) },
    expected: { ok: false, code: 'validation_failed', fieldErrors: { request: 'too_long' } },
  },
  {
    name: 'AC-02-08: params không phải object → invalid_input',
    workflow: PARAMS_WORKFLOW,
    input: { params: ['ABC-1'] },
    expected: { ok: false, code: 'invalid_input', fieldErrors: { params: 'type' } },
  },
];
