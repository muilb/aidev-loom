// @vitest-environment jsdom
// T-05-13: hộp thoại Session mới với workflow của project (plan F05 §11.5; F02 R3, R6, R7): Xem trước hiện bản sẽ chạy, mọi lần
// tạo gửi `expectedWorkflow`; `workflow_changed` đọc lại Xem trước và giữ nội dung đã nhập (AC-05-18).
import { WORKFLOW_SCHEMA, type Workflow, type WorkflowSummary } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { FAKE_BASE_SHA, FAKE_CHAT_WORKFLOW, createFakeNewSession } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialogProvider, useNewSessionDialog, type NewSessionDialogApi } from '../src/dialogs/new-session/index.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const WEB = FAKE_PROJECT_IDS.webShop;
const REVIEW: WorkflowSummary = { ...FAKE_CHAT_WORKFLOW, id: 'review-x', title: 'Review X', source: 'project', input: { request: 'optional' } };
const REVIEW_YAML: Workflow = { schema: WORKFLOW_SCHEMA, id: 'review-x', title: 'Review X', steps: [{ id: 'chat', uses: 'agent', with: { role: 'assistant', profile: 'read-only', prompt: 'Xem lại' } }] };

function setup(o: { untrusted?: boolean; bareFake?: boolean } = {}) {
  const live = { hash: 'a'.repeat(64), untrusted: o.untrusted ?? false, hold: null as Promise<void> | null };
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, REVIEW], untrusted: () => live.untrusted, hash: () => live.hash });
  const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers, ...createFakeProjects().handlers, ...ns.handlers } });
  // `hold`: giữ câu trả lời Xem trước để thấy trạng thái lúc đang đọc lại.
  engine.handle('workflow.preview', async (input) => {
    await live.hold;
    return ns.handlers['workflow.preview'](input);
  });
  if (o.bareFake) {
    // Engine chưa điền `workflow` / `trust` ở Xem trước (contracts cho phép vắng cả hai).
    engine.handle('workflow.preview', (input) => {
      const { workflow: _w, trust: _t, ...rest } = ns.handlers['workflow.preview'](input);
      return rest;
    });
    engine.handle('workflow.get', () => ({ workflow: REVIEW_YAML, source: 'project', hash: live.hash }));
  }
  const onOpenTrust = vi.fn();
  let api: NewSessionDialogApi | undefined;
  const Grab = () => {
    api = useNewSessionDialog();
    return null;
  };
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n('vi')}>
          <NewSessionDialogProvider onOpenTrust={onOpenTrust}>
            <Grab />
          </NewSessionDialogProvider>
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  const open = async () => {
    act(() => api?.open({ projectId: WEB, workflowId: 'review-x' }));
    await screen.findByRole('dialog', { name: 'Session mới' });
  };
  const calls = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input as Record<string, unknown>);
  return { user: userEvent.setup(), engine, live, open, calls, created: ns.created, onOpenTrust };
}

const request = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /Yêu cầu/ });
const start = () => screen.getByRole('button', { name: /Bắt đầu/ });
const enabled = () => waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));

describe('Bản sẽ chạy và expectedWorkflow (plan F05 §11.5)', () => {
  it('AC-05-18: Xem trước hiện nguồn + commit của workflow project; Bắt đầu gửi đúng source + hash Xem trước đã đọc', async () => {
    const env = setup();
    await env.open();
    expect(await screen.findByText(/Bản sẽ chạy: project/)).toBeTruthy();
    expect(screen.getByText(`commit ${FAKE_BASE_SHA.remote.slice(0, 12)}`).getAttribute('title')).toBe(FAKE_BASE_SHA.remote);
    await env.user.type(request(), 'Xem lại PR');
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.calls('session.create')[0]).toMatchObject({ workflowId: 'review-x', projectId: WEB, expectedWorkflow: { source: 'project', hash: 'a'.repeat(64) } });
  });

  it('Xem trước chưa có `workflow` → vẫn gửi expectedWorkflow, lấy từ workflow.get lúc bấm', async () => {
    const env = setup({ bareFake: true });
    await env.open();
    await env.user.type(request(), 'Xem lại PR');
    await enabled();
    expect(screen.queryByText(/Bản sẽ chạy/)).toBeNull();
    await env.user.click(start());
    await waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.calls('workflow.get')).toEqual([{ id: 'review-x', projectId: WEB }]);
    expect(env.calls('session.create')[0]?.['expectedWorkflow']).toEqual({ source: 'project', hash: 'a'.repeat(64) });
  });

  it('built-in: chỉ hiện nguồn, không hiện commit', async () => {
    const env = setup();
    await env.open();
    await env.user.click(await screen.findByRole('radio', { name: /Chat/ }));
    expect(await screen.findByText(/Bản sẽ chạy: built-in/)).toBeTruthy();
    expect(screen.queryByText(/^commit /)).toBeNull();
  });

  it('AC-05-18: bản ở base đổi giữa Xem trước và tạo → báo rõ, đọc lại Xem trước, giữ nội dung; bấm lại gửi mã mới và tạo được', async () => {
    const env = setup();
    await env.open();
    await env.user.type(request(), 'Xem lại PR');
    await enabled();
    const previews = env.calls('workflow.preview').length;
    env.live.hash = 'b'.repeat(64);
    let release: () => void = () => {};
    env.live.hold = new Promise<void>((r) => (release = r));
    await env.user.click(start());
    expect(await screen.findByText('Workflow ở base vừa đổi so với bản bạn đã xem. Xem trước đã tải lại bản mới; xem lại rồi bấm Bắt đầu.')).toBeTruthy();
    expect(env.created).toHaveLength(0);
    await waitFor(() => expect(env.calls('workflow.preview').length).toBeGreaterThan(previews));
    // Chưa có bản mới thì chưa cho bấm lại với mã cũ.
    expect(start().getAttribute('aria-disabled')).toBe('true');
    release();
    expect(env.calls('workflow.list').length).toBeGreaterThan(1);
    expect(request().value).toBe('Xem lại PR');
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.calls('session.create').at(-1)?.['expectedWorkflow']).toEqual({ source: 'project', hash: 'b'.repeat(64) });
  });
});
