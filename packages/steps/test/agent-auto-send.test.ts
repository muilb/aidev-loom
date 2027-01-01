// T-17-100: ghi nhớ của bước `agent` có được tự gửi lên trạm không (F15 R37; AC-17-64).
import type { AgentStep, Finding, SessionSummary } from '@aidev/contracts';
import type { AgentTurnRequest, StepContext } from '@aidev/kernel';
import { expect, it } from 'vitest';
import { agentStep, type AgentStepConfig } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const OK: AgentStepConfig = { role: 'planner', profile: 'none', memory: 'off', notes: true, prompt: 'ghi lại: {{session.request}}' };
const CLEAN: SessionSummary = { steps: [], checks: [], changeRequests: [], findings: [], files: [], lessons: [], onCard: false };
const finding = { severity: 'major', file: 'a.ts', line: 1, message: 'lỗi', state: 'open', note: null } as const;

type Over = Partial<StepContext<AgentStepConfig>>;
/** `seen`: điều đã ghi vào output của lần chạy. */
const seen = async (...at: Parameters<typeof output>) => (await output(...at)).notesAutoSend;
async function output(keys: Partial<AgentStepConfig> = {}, over: Over = {}, summary: Partial<SessionSummary> = {}): Promise<{ notesAutoSend?: unknown; notesSawLessons?: unknown }> {
  const config = { ...OK, ...keys } as AgentStepConfig;
  const step: AgentStep = { id: 'ghi', uses: 'agent', with: config };
  const calls: AgentTurnRequest[] = [];
  const ctx: StepContext<AgentStepConfig> = {
    ...NO_GATEWAYS, config, step,
    session: { id: 'S', seq: 1, title: 'T', request: 'R', params: {}, iteration: 1, projectId: null },
    project: null, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null },
    summary: { session: () => Promise.resolve({ ...CLEAN, ...summary }) },
    agents: {
      run: (req) => (calls.push(req), Promise.resolve({ ok: true, finalText: '', structured: { notes: [] }, sdkSessionId: 's', agent: { provider: 'claude', model: 'm' } })),
      noteRateLimited: () => {}, plugin: () => Promise.resolve({ name: 'repo', commands: ['ghi'], skills: ['x'] } as never),
    },
    signal: new AbortController().signal, sleep: () => Promise.resolve(), ...over,
  };
  const r = await agentStep.run(ctx);
  expect([r.status, calls.length]).toEqual(['passed', 1]);
  return r.status === 'passed' ? (r.output as object) : {};
}

it('AC-17-64: bước chỉ thấy đề bài thì được tự gửi; bước không trả ghi nhớ thì không ghi gì', async () => {
  expect(await seen()).toBe('ok');
  expect(await seen({ prompt: '{{ params.a }} {{project.name}} {{steps.code.status}}' })).toBe('ok');
  expect(await seen({ prompt: '{{\n\tparams.a\n}}' })).toBe('ok');
  expect(await seen({ summary: 'off', changes: 'off', skills: 'off', continue_session: false, project_instructions: false })).toBe('ok');
  expect(await seen({ notes: false })).toBeUndefined();
});

it.each<[string, Partial<AgentStepConfig>]>([
  ['profile', { profile: 'read-only' }], ['memory', { memory: undefined }], ['memory', { memory: { level: 'lean' } }],
  ['continue_session', { continue_session: true }], ['skills', { skills: ['x'] }], ['project_instructions', { project_instructions: true }],
  ['output', { prompt: 'xem {{steps.review.output.finalText}}' }], ['output', { prompt: '{{ steps.code.output }}' }],
  ['output', { prompt: 'xem {{\n  steps.review.output.finalText\n}}' }], ['output', { prompt: 'xem {{\tsteps.review.output\t}}' }], ['output', { prompt: '{{ params.a }} {{ steps.review.output || 1 }}' }],
  ['command', { prompt: '/ghi lại' }],
  ['khoa_moi', { khoa_moi: true } as never],
])('AC-17-64: %s → không tự gửi', async (why, keys) => expect(await seen(keys)).toBe(why));

it('AC-17-64: prompt lấy từ file và chữ trong khuôn trả lời cũng được xét', async () => {
  const notes = { type: 'array', items: { type: 'object', properties: { outcome: { type: 'string', enum: ['success', 'failure'] }, title: { type: 'string' }, what: { type: 'string' } }, required: ['outcome', 'title', 'what'], additionalProperties: false } };
  expect(await seen({}, { promptText: 'theo {{steps.review.output}}' })).toBe('output');
  expect(await seen({}, { promptText: 'theo {{\r\n\tsteps.review.output\r\n}}' })).toBe('output');
  expect(await seen({ output_schema: { type: 'object', description: '{{steps.review.output}}', properties: { notes }, required: ['notes'], additionalProperties: false } } as never)).toBe('output');
});

it.each<[string, Over]>([
  ['feedback', { feedback: [finding] as unknown as readonly Finding[] }], ['humanFeedback', { humanFeedback: { approvalId: 'a', comment: 'sửa lại' } }],
  ['resumeNote', { resumeNote: 'để ý chỗ này' }], ['attachments', { attachments: { block: 'b', images: [], prompt: 'p' } }],
])('AC-17-64: bước nhận %s → không tự gửi', async (why, over) => expect(await seen({}, over)).toBe(why));

it('AC-17-64: tóm tắt xét theo chữ thật đã vào prompt, không theo việc session có thẻ hay chưa', async () => {
  const said = { findings: [finding], changeRequests: ['sửa lại'] };
  const summary = 'session' as const;
  expect(await seen({ summary })).toBe('ok');
  // Bước chạy trước khi biết session thuộc thẻ: finding đã vào prompt, gắn thẻ sau cũng không đổi được.
  expect(await seen({ summary }, {}, said)).toBe('summary');
  expect(await seen({ summary }, {}, { findings: [finding] })).toBe('summary');
  expect(await seen({ summary }, {}, { changeRequests: ['x'] })).toBe('summary');
  expect(await seen({ summary }, {}, { ...said, onCard: true })).toBe('ok');
});

it('R37: prompt có tiêu đề bài học của repo thì vẫn tự gửi, và bước ghi lại điều đó', async () => {
  const lessons = ['Token hết hạn'];
  expect(await output({ summary: 'session' }, {}, { lessons })).toMatchObject({ notesAutoSend: 'ok', notesSawLessons: true });
  expect((await output({ summary: 'session' })).notesSawLessons).toBeUndefined();
  expect((await output({}, {}, { lessons })).notesSawLessons).toBeUndefined();
  expect((await output({ summary: 'session', notes: false }, {}, { lessons })).notesSawLessons).toBeUndefined();
});
