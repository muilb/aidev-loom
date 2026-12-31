// @vitest-environment jsdom
// "Soạn workflow" trong chat (F04 R12; T-05-45): nút gửi, khối trong câu trả lời, "Nhờ AI sửa lỗi".
import { ApiFailure, apiError, type Id, MAX_REQUEST_CHARS, readWorkflowBlock, splitDraftMessage, type TranscriptEntry, WORKFLOW_FENCE, type WorkflowDraftBlock, workflowJsonSchemas, workflowMessage } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { WorkflowDraftContext } from '../../workflows/ai-draft/draft-context.ts';
import { workflowBlockReader } from '../../workflows/ai-draft/block-reader.tsx';
import { fakeProjectConfig } from '../../projects/fake-config.ts';
import { FAKE_CHECKS, FAKE_CHECKS_MISSING } from '../../projects/fake-checks.ts';
import { createFakeSettings } from '../../settings/fake.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { ConversationTab } from '../transcript/ConversationTab.tsx';
import { ReplyReadersContext } from '../transcript/reply-blocks.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const PROJECT = '01J00000000000000000000PRJ';
const session = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId: PROJECT as Id | null };
const DRAFT: WorkflowDraftBlock = { yaml: 'schema: aidev/workflow@1\nid: a1\n', prompts: [], why: [], map: [], missing: [] };
const block = (more: object = {}) => `Đây là workflow.\n\n\`\`\`${WORKFLOW_FENCE}\n${JSON.stringify({ ...DRAFT, ...more })}\n\`\`\``;
const ask = workflowMessage({ text: 'soạn quy trình sửa lỗi', roles: [], checks: null, workflows: [], budget: { tokens: 1, turns: 1, minutes: 1 }, schemas: workflowJsonSchemas() }).text;
const role = { projectId: null, chain: null, overridesApp: false, workflowsUsing: 0, overriddenBy: [], uncommitted: false };

const talk = (...turns: [user: string, reply: string][]): TranscriptEntry[] =>
  turns.flatMap(([user, reply], i) => [{ type: 'user' as const, text: user }, { type: 'text' as const, text: reply }].map((item, j) => ({ id: `e:${String(i * 2 + j + 1).padStart(8, '0')}`, stepRunId: fakeId(1, '01S'), turn: i + 1, ts: i, item })));

function setup(entries: TranscriptEntry[] = [], projectId: Id | null = PROJECT) {
  const engine = createFakeEngine();
  engine.handle('session.get', () => ({ ...session, projectId }));
  engine.handle('workflow.list', () => ({ items: [] }));
  engine.handle('workflow.schema', () => workflowJsonSchemas());
  engine.handle('input.submit', () => ({ session }));
  engine.handle('settings.get', createFakeSettings().handlers['settings.get']);
  engine.handle('project.checks', () => FAKE_CHECKS);
  engine.handle('project.config', () => {
    const c = fakeProjectConfig();
    return { ...c, teamConstraints: { ...c.teamConstraints, requires: { range: '>=2.0.0', satisfied: true }, restrict: { providers: ['claude-code'] } } };
  });
  engine.handle('roles.list', () => ({
    items: [
      { ...role, id: 'reviewer', base: 'reviewer', source: 'builtin', label: null },
      { ...role, id: 'docs', base: 'assistant', source: 'app', label: 'Bản cũ' },
      { ...role, id: 'docs', base: 'assistant', source: 'project', projectId: PROJECT, label: { vi: 'Viết tài liệu' }, overridesApp: true },
    ],
    errors: [],
  }));
  registerFakeTranscript(engine, new Map([[session.id, entries]]));
  return renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
}
type Engine = ReturnType<typeof setup>['engine'];
const button = () => screen.findByRole<HTMLButtonElement>('button', { name: 'Soạn workflow' });
const input = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Tin nhắn' });
async function sent(engine: Engine): Promise<string> {
  await waitFor(() => expect(engine.calls.some((c) => c.name === 'input.submit')).toBe(true));
  return (engine.calls.find((c) => c.name === 'input.submit')?.input as { text: string }).text;
}

describe('gửi "Soạn workflow" (T-05-45)', () => {
  it('AC-04-18: gửi câu người dùng kèm vai trò, check, luật của project; vai trò của project thay vai trò app cùng tên', async () => {
    const { engine } = setup();
    const b = await button();
    fireEvent.change(input(), { target: { value: 'soạn quy trình sửa lỗi' } });
    fireEvent.click(b);
    const got = splitDraftMessage(await sent(engine));
    expect([got?.kind, got?.text]).toEqual(['workflow-draft', 'soạn quy trình sửa lỗi']);
    for (const s of ['reviewer: reviewer\n', 'docs: assistant, Viết tài liệu', 'lint\nunit', 'allowed providers: claude-code', '>=2.0.0'.replace('>', '&gt;')]) expect(got?.attachment).toContain(s);
    expect(got?.attachment).not.toContain('Bản cũ');
    expect(input().value).toBe('');
  });

  it('F04 R12: ô trống vẫn soạn được từ những gì vừa nói; project chưa có file check thì nói rõ cho agent', async () => {
    const { engine } = setup();
    engine.handle('project.checks', () => FAKE_CHECKS_MISSING);
    fireEvent.click(await button());
    const got = splitDraftMessage(await sent(engine));
    expect([got?.text, got?.attachment.includes('no .aidev/checks.yaml yet')]).toEqual(['', true]);
  });

  it('F04 R12: không đọc được danh sách vai trò thì không gửi, chữ về lại ô nhập', async () => {
    const { engine } = setup();
    engine.handle('roles.list', () => {
      throw new ApiFailure(apiError('internal', 'x'));
    });
    const b = await button();
    fireEvent.change(input(), { target: { value: 'abc' } });
    fireEvent.click(b);
    expect((await screen.findByRole('alert')).textContent).toContain('internal');
    expect([input().value, engine.calls.some((c) => c.name === 'input.submit')]).toEqual(['abc', false]);
  });

  it('F04 R12: gần hết chỗ mới báo số ký tự; quá trần thì khoá nút, và câu dài nhất cho phép vẫn vừa một tin', async () => {
    const { engine } = setup();
    const b = await button();
    const type = (n: number) => fireEvent.change(input(), { target: { value: 'a'.repeat(n) } });
    type(100);
    expect(screen.queryByText(/^Soạn workflow: còn/)).toBeNull();
    type(3_500);
    const left = Number(screen.getByText(/^Soạn workflow: còn/).textContent?.replace(/\D/g, ''));
    type(3_500 + left + 1);
    expect([screen.getByText(/chưa soạn workflow được/).textContent, b.disabled]).toEqual(['Quá 1 ký tự nên chưa soạn workflow được', true]);
    type(3_500 + left);
    expect(b.disabled).toBe(false);
    fireEvent.click(b);
    expect((await sent(engine)).length).toBeLessThanOrEqual(MAX_REQUEST_CHARS);
  });

  it('AC-04-18: chat không có project thì không có nút, khối chỉ là chữ', async () => {
    setup(talk([ask, block()]), null);
    await waitFor(() => expect(document.querySelector('.md pre')?.textContent).toContain('aidev/workflow@1'));
    expect(screen.queryByRole('button', { name: 'Soạn workflow' })).toBeNull();
    expect(screen.queryByText('Workflow nháp')).toBeNull();
  });
});

describe('khối workflow trong câu trả lời (T-05-45)', () => {
  it('AC-04-18: khối ở câu trả lời của tin thường chỉ là chữ; sau "Soạn workflow" thì thành bản nháp, hội thoại hiện câu người dùng kèm nhãn', async () => {
    setup(talk(['cho ví dụ', block()], [ask, block()]));
    await screen.findByText('Workflow nháp');
    expect(document.querySelectorAll('.md pre')).toHaveLength(1);
    expect(screen.getByText('soạn quy trình sửa lỗi')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Soạn workflow: / })).toBeTruthy();
  });

  it.each([
    ['hai khối', `${block()}\n\n${block()}`, 'Câu trả lời có hơn một workflow nháp.'],
    ['khối dở', block().slice(0, -4), 'Bản nháp bị dừng giữa chừng, chưa viết xong.'],
    ['thừa mục lạ', block({ 'x\u202e': 1 }), 'Mục "x⟨U+202E⟩" thiếu, sai hoặc không có trong khuôn.'],
  ])('AC-04-18: %s → báo sai khuôn, "Nhờ AI sửa lỗi" gửi một tin "Soạn workflow" có lỗi đó', async (_, reply, line) => {
    const { engine } = setup(talk([ask, reply]));
    await screen.findByText(line);
    fireEvent.click(screen.getByRole('button', { name: 'Nhờ AI sửa lỗi' }));
    const got = splitDraftMessage(await sent(engine));
    expect([got?.kind, got?.text.includes(`- ${line}`)]).toEqual(['workflow-draft', true]);
  });

  it('AC-04-18: soạn lại thì chỉ khối mới nhất mở được; điều app chưa làm được vẫn hiện', async () => {
    const engine = createFakeEngine();
    registerFakeTranscript(engine, new Map([[session.id, talk([ask, block()], ['thêm bước', block({ yaml: 'mới', missing: ['gửi Slack'] })])]]));
    const open = vi.fn<(d: WorkflowDraftBlock) => void>();
    const view = (answering: boolean) => (
      <WorkflowDraftContext value={{ canSend: true, answering, ask: () => Promise.resolve(), open }}>
        <ReplyReadersContext value={[workflowBlockReader]}>
          <ConversationTab sessionId={session.id} />
        </ReplyReadersContext>
      </WorkflowDraftContext>
    );
    const r = renderWithEngine(view(false), { engine });
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bản nháp' }));
    expect(open.mock.calls.map(([d]) => d.yaml)).toEqual(['mới']);
    expect(screen.getByText('gửi Slack')).toBeTruthy();
    expect(screen.getByText('Đã có bản mới hơn bên dưới.')).toBeTruthy();
    r.unmount();
    renderWithEngine(view(true), { engine });
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Xem bản nháp' })).disabled).toBe(true);
  });

  it('khối mẫu trong test đúng khuôn thật', () => {
    expect(readWorkflowBlock(block()).state).toBe('ready');
  });
});
