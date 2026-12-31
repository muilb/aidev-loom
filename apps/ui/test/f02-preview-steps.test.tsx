// @vitest-environment jsdom
// T-02-10 (phần 1): Xem trước Phase 2 của hộp thoại Session mới (F02 R6): bước có `when` sai bị gạch theo tham số đang
// nhập; dòng Jev bật / tắt của project. Ô budget (R6b) ở phần 2.
import { ApiFailure, apiError, type SessionDetail, type WorkflowPreview } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, createFakeNewSession, type FakeNewSessionOptions } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialog } from '../src/dialogs/new-session/index.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const FIX_STEPS: FakeNewSessionOptions['steps'] = { 'fix-ticket': [{ id: 'plan', when: 'params.approvePlan' }, { id: 'code' }, { id: 'test' }] };
/** Như `implement`: bắt buộc có yêu cầu, một tham số bật / tắt. */
const NEEDS_REQUEST: typeof FAKE_FIX_TICKET_WORKFLOW = {
  ...FAKE_FIX_TICKET_WORKFLOW,
  id: 'needs-request',
  title: 'Cần yêu cầu',
  input: { request: 'required' },
  params: { approvePlan: { type: 'boolean', default: false } },
};

async function open(workflowId: string, opts: FakeNewSessionOptions = {}, lng: 'vi' | 'ja' = 'vi', over: FakeHandlers = {}) {
  const settings = createFakeSettings();
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW], steps: FIX_STEPS, ...opts });
  const engine = createFakeEngine({ handlers: { ...settings.handlers, ...createFakeProjects().handlers, ...ns.handlers, ...over } });
  const onCreated = vi.fn<(s: SessionDetail) => void>();
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n(lng)}>
          <NewSessionDialog open onOpenChange={() => {}} projectId={null} workflowId={workflowId} onCreated={onCreated} />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  const user = userEvent.setup();
  await screen.findByText(lng === 'vi' ? 'Các bước' : 'ステップ');
  return { engine, user, onCreated };
}

describe('bước và Jev trong Xem trước (F02 R6, T-02-10)', () => {
  it('bước có `when` sai bị gạch theo tham số đang nhập; bật tham số → bước hết gạch', async () => {
    const env = await open('fix-ticket');
    await env.user.type(screen.getByRole('textbox', { name: /Mã ticket/ }), 'ABC-123');
    const steps = () => screen.getByText('Các bước').nextElementSibling as HTMLElement;
    await waitFor(() => expect(steps().querySelector('s')?.textContent).toBe('plan'));
    expect(within(steps()).getByText('(bỏ qua: điều kiện when sai)')).toBeTruthy();
    await env.user.click(screen.getByRole('switch', { name: 'approvePlan' }));
    await waitFor(() => expect(steps().querySelector('s')).toBeNull());
    expect(steps().textContent).toBe('plancodetest');
    const previews = env.engine.calls.filter((c) => c.name === 'workflow.preview');
    expect(previews.at(-1)?.input).toMatchObject({ id: 'fix-ticket', params: { ticket: 'ABC-123', approvePlan: true } });
  });

  it('T-12-74: danh sách model đọc chậm → bước, budget hiện ngay, phần Agent báo đang đọc và chưa bắt đầu được; đọc xong thì điền', async () => {
    let done = () => {};
    const reading = new Promise<void>((r) => (done = r));
    const wf = { ...FAKE_CHAT_WORKFLOW, id: 'cham', title: 'Chậm', input: { request: 'none' as const } };
    const ns = createFakeNewSession({ workflows: [wf] });
    const env = await open('cham', { workflows: [wf] }, 'vi', {
      'workflow.preview': async (input) => {
        const all = await ns.handlers['workflow.preview'](input);
        if (input.quick) return { ...all, agents: [], agentsPending: true };
        await reading;
        return all;
      },
    });
    const agents = () => screen.getByText('Agent').nextElementSibling as HTMLElement;
    const start = () => screen.getByRole('button', { name: /^Bắt đầu/ }).getAttribute('aria-disabled');
    expect(within(agents()).getByRole('status').textContent).toBe('Đang đọc danh sách model…');
    expect(screen.getByText('Mức A — agent có quyền như tài khoản của bạn')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Budget' })).toBeTruthy();
    expect(start()).toBe('true');
    done();
    await waitFor(() => expect(agents().textContent).toBe('assistant: claude / claude-sonnet-5-5'));
    await waitFor(() => expect(start()).not.toBe('true'));
    // Engine trả đủ ngay từ lần đầu thì không hỏi lần thứ hai.
    expect(env.engine.calls.filter((c) => c.name === 'workflow.preview' && !(c.input as { quick?: true }).quick)).toHaveLength(1);
  });

  /** Engine trả bản nhanh trước, `full` quyết định bản đủ. */
  const openSlow = (full: (all: WorkflowPreview) => WorkflowPreview) => {
    const wf = { ...FAKE_CHAT_WORKFLOW, id: 'cham', title: 'Chậm', input: { request: 'none' as const } };
    const ns = createFakeNewSession({ workflows: [wf] });
    return open('cham', { workflows: [wf] }, 'vi', {
      'workflow.preview': async (input) => {
        const all = await ns.handlers['workflow.preview'](input);
        return input.quick ? { ...all, agents: [], agentsPending: true } : full(all);
      },
    });
  };
  const start = () => screen.getByRole('button', { name: /^Bắt đầu/ }).getAttribute('aria-disabled');

  it('T-12-74: bản đủ đọc lỗi → báo lỗi, không kẹt ở "Đang đọc danh sách model…"', async () => {
    let fail = () => {};
    const failed = new Promise<void>((r) => (fail = r));
    const ns = createFakeNewSession();
    await open('chat', {}, 'vi', {
      'workflow.preview': async (input) => {
        if (input.quick) return { ...(await ns.handlers['workflow.preview'](input)), agents: [], agentsPending: true };
        await failed;
        throw new ApiFailure(apiError('internal', 'fake: hỏng'));
      },
    });
    fail();
    expect(await screen.findByText('Không tải được dữ liệu (mã internal).')).toBeTruthy();
    expect(screen.queryByText('Đang đọc danh sách model…')).toBeNull();
    expect(start()).toBe('true');
  });

  it('T-12-74: workflow đổi giữa hai lần hỏi → hiện cả bản mới, không kẹt, không trộn bước cũ với agent mới', async () => {
    await openSlow((all) => ({ ...all, workflow: all.workflow && { ...all.workflow, hash: 'f'.repeat(64) }, steps: all.steps.map((s) => ({ ...s, id: 'buoc-moi' })) }) as WorkflowPreview);
    await waitFor(() => expect(screen.getByText('Agent').nextElementSibling?.textContent).toBe('assistant: claude / claude-sonnet-5-5'));
    expect(screen.getByText('Các bước').nextElementSibling?.textContent).toContain('buoc-moi');
    await waitFor(() => expect(start()).not.toBe('true'));
  });

  it('yêu cầu còn trống: Xem trước vẫn theo tham số đang nhập, nút Bắt đầu vẫn khoá (T-02-16)', async () => {
    const env = await open('needs-request', { workflows: [FAKE_CHAT_WORKFLOW, NEEDS_REQUEST], steps: { 'needs-request': FIX_STEPS['fix-ticket'] ?? [] } });
    const steps = () => screen.getByText('Các bước').nextElementSibling as HTMLElement;
    const crossed = () => steps().querySelector('s')?.textContent;
    const start = () => screen.getByRole('button', { name: /^Bắt đầu/ }).getAttribute('aria-disabled');
    // Trống + tắt → gạch; trống + bật → không gạch.
    await waitFor(() => expect(crossed()).toBe('plan'));
    await env.user.click(screen.getByRole('switch', { name: 'approvePlan' }));
    await waitFor(() => expect(crossed()).toBeUndefined());
    expect(start()).toBe('true');
    // Có chữ + bật → không gạch; có chữ + tắt → gạch.
    await env.user.type(screen.getByRole('textbox', { name: /Yêu cầu/ }), 'Sửa màn đăng nhập');
    await waitFor(() => expect(start()).toBe('false'));
    expect(crossed()).toBeUndefined();
    await env.user.click(screen.getByRole('switch', { name: 'approvePlan' }));
    await waitFor(() => expect(crossed()).toBe('plan'));
  });

  it('dòng Jev theo project: on / off / shadow', async () => {
    await open('chat', { decisions: 'on' });
    expect(screen.getByText('Jev bật')).toBeTruthy();
    cleanup();
    await open('chat');
    expect(screen.getByText('Jev tắt')).toBeTruthy();
    cleanup();
    await open('chat', { decisions: 'shadow' });
    expect(screen.getByText('Jev chạy shadow (chỉ ghi lại, không quyết định)')).toBeTruthy();
  });

  it('tiếng Nhật: dòng Jev', async () => {
    await open('chat', { decisions: 'on' }, 'ja');
    expect(screen.getByText('Jev オン')).toBeTruthy();
  });
});
