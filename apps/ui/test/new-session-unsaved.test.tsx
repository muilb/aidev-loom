// @vitest-environment jsdom
// T-12-76: hộp Session mới lỗi lúc vẽ thì khung báo lỗi nói trước là tải lại sẽ mất yêu cầu vừa gõ; "Hiện lại" thì chữ còn nguyên.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { createFakeNewSession, FAKE_CHAT_WORKFLOW } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialogProvider, useNewSessionDialog, type NewSessionDialogApi } from '../src/dialogs/new-session/index.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { renderWithEngine } from '../src/screens/sessions/test-utils.tsx';
import { createFakeSettings } from '../src/screens/settings/fake.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { useUnsaved } from '../src/shell/unsaved.ts';

const state = vi.hoisted(() => ({ broken: false }));
vi.mock('../src/dialogs/new-session/PreviewPanel.tsx', () => ({
  PreviewPanel: () => {
    if (state.broken) throw new Error('hỏng ở Xem trước');
    return null;
  },
}));

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  state.broken = false;
  vi.restoreAllMocks();
});

const LOSE = 'sẽ mất 1 thay đổi chưa lưu';
const box = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: /Yêu cầu/ });

function setup() {
  const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers, ...createFakeProjects().handlers, ...createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW] }).handlers } });
  let api: NewSessionDialogApi | undefined;
  const Grab = () => ((api = useNewSessionDialog()), null);
  renderWithEngine(<NewSessionDialogProvider onOpenSecurity={() => {}}><Grab /></NewSessionDialogProvider>, { engine });
  const Count = () => <output>{useUnsaved()}</output>;
  const count = render(<EngineProvider transport={engine}><Count /></EngineProvider>).container;
  const dialog = () => api as NewSessionDialogApi;
  return { user: userEvent.setup(), dialog, count: () => count.textContent, open: (o?: Parameters<NewSessionDialogApi['open']>[0]) => act(() => dialog().open(o)) };
}

describe('Tải lại cửa sổ khi hộp Session mới lỗi (T-12-76)', () => {
  it('đã gõ yêu cầu: báo trước sẽ mất; "Hiện lại" thì chữ còn nguyên', async () => {
    const { user, open } = setup();
    open();
    await user.type(await box(), 'sửa giúp');
    state.broken = true;
    await user.type(await box(), '!');
    expect((await screen.findByRole('alert')).textContent).toContain(LOSE);
    state.broken = false;
    await user.click(screen.getByRole('button', { name: 'Hiện lại' }));
    expect((await box()).value).toContain('sửa giúp');
  });

  it('chưa gõ gì, kể cả khi yêu cầu được điền sẵn: không báo', async () => {
    const { count, open } = setup();
    state.broken = true;
    open({ workflowId: FAKE_CHAT_WORKFLOW.id, request: 'điền sẵn' });
    expect((await screen.findByRole('alert')).textContent).not.toContain('chưa lưu');
    expect(count()).toBe('0');
  });

  it('yêu cầu điền sẵn rồi người dùng sửa: tính là chưa gửi; sửa về đúng chữ cũ thì thôi', async () => {
    const { user, count, open } = setup();
    open({ workflowId: FAKE_CHAT_WORKFLOW.id, request: 'điền sẵn' });
    await user.type(await box(), '!');
    await waitFor(() => expect(count()).toBe('1'));
    await user.type(await box(), '{Backspace}');
    await waitFor(() => expect(count()).toBe('0'));
  });

  it('xoá hết chữ, hoặc đóng hộp: không còn tính là chưa gửi', async () => {
    const { user, count, dialog, open } = setup();
    open();
    await user.type(await box(), 'a');
    await waitFor(() => expect(count()).toBe('1'));
    await user.clear(await box());
    await waitFor(() => expect(count()).toBe('0'));
    await user.type(await box(), 'b');
    await waitFor(() => expect(count()).toBe('1'));
    act(() => dialog().close());
    await waitFor(() => expect(count()).toBe('0'));
  });
});
