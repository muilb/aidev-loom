// @vitest-environment jsdom
// T-02-10 (phần 1): Xem trước Phase 2 của hộp thoại Session mới (F02 R6): bước có `when` sai bị gạch theo tham số đang
// nhập; dòng Jev bật / tắt của project. Ô budget (R6b) ở phần 2.
import { ApiFailure, apiError, type SessionDetail, type WorkflowPreview } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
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

async function open(workflowId: string, opts: FakeNewSessionOptions = {}, lng: 'vi' | 'ja' = 'vi', tweak: (engine: ReturnType<typeof createFakeEngine>, ns: ReturnType<typeof createFakeNewSession>) => void = () => {}) {
  const settings = createFakeSettings();
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW], steps: FIX_STEPS, ...opts });
  const engine = createFakeEngine({ handlers: { ...settings.handlers, ...createFakeProjects().handlers, ...ns.handlers } });
  tweak(engine, ns);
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

describe('danh sách model của hãng đọc lâu (T-12-74)', () => {
  const start = () => screen.getByRole('button', { name: /^Bắt đầu/ });
  const agents = () => screen.getByText('Agent', { selector: 'dt' }).nextElementSibling as HTMLElement;

  /** Bản đủ chỉ trả lời khi được mở; bản `partial` trả lời ngay, chưa có agent. */
  async function openSlow() {
    let answer = { ok: () => {}, fail: () => {} };
    const env = await open('fix-ticket', {}, 'vi', (engine, ns) =>
      engine.handle('workflow.preview', (input) => {
        const full = ns.handlers['workflow.preview'](input) as WorkflowPreview;
        if (input.partial) return { ...full, agents: [], agentsPending: true };
        return new Promise((resolve, reject) => (answer = { ok: () => resolve(full), fail: () => reject(new ApiFailure(apiError('internal', 'x'))) }));
      }));
    await env.user.type(screen.getByRole('textbox', { name: /Mã ticket/ }), 'ABC-123');
    return { ...env, answer: () => answer };
  }

  it('các bước và budget hiện ngay, phần Agent báo đang đọc, chưa bắt đầu được; có agent rồi thì bắt đầu được', async () => {
    const env = await openSlow();
    expect((screen.getByText('Các bước').nextElementSibling as HTMLElement).textContent).toContain('code');
    expect(screen.getByRole('group', { name: 'Budget' })).toBeTruthy();
    expect(within(agents()).getByRole('status').textContent).toBe('Đang đọc danh sách model của các hãng…');
    await env.user.click(start());
    expect(start().getAttribute('aria-disabled')).toBe('true');
    expect(env.engine.calls.some((c) => c.name === 'session.create')).toBe(false);
    env.answer().ok();
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    expect(within(agents()).queryByRole('status')).toBeNull();
    expect(within(agents()).getAllByRole('listitem').length).toBeGreaterThan(0);
  });

  it('đọc bản đủ bị lỗi → báo lỗi, không kẹt ở chữ đang đọc', async () => {
    const env = await openSlow();
    env.answer().fail();
    expect(await screen.findByText(/internal/)).toBeTruthy();
    expect(screen.queryByText('Đang đọc danh sách model của các hãng…')).toBeNull();
  });

  it('danh sách model có sẵn thì chỉ hỏi một lần', async () => {
    const env = await open('fix-ticket');
    expect(env.engine.calls.filter((c) => c.name === 'workflow.preview').every((c) => (c.input as { partial?: true }).partial === true)).toBe(true);
  });
});
