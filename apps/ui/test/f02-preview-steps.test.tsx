// @vitest-environment jsdom
// T-02-10 (phần 1): Xem trước Phase 2 của hộp thoại Session mới (F02 R6): bước có `when` sai bị gạch theo tham số đang
// nhập; dòng Jev bật / tắt của project. Ô budget (R6b) ở phần 2.
import type { SessionDetail } from '@aidev/contracts';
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

async function open(workflowId: string, opts: FakeNewSessionOptions = {}, lng: 'vi' | 'ja' = 'vi') {
  const settings = createFakeSettings();
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW], steps: FIX_STEPS, ...opts });
  const engine = createFakeEngine({ handlers: { ...settings.handlers, ...createFakeProjects().handlers, ...ns.handlers } });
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
  await user.click(await screen.findByText(lng === 'vi' ? 'Xem trước' : 'プレビュー'));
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
