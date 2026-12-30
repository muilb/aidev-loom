// @vitest-environment jsdom
// T-05-13: hộp thoại Session mới với workflow của project (plan F05 §11.5; F02 R3, R6, R7; F12 R2d): Xem trước hiện bản sẽ chạy,
// mọi lần tạo gửi `expectedWorkflow`; `workflow_changed` đọc lại Xem trước và giữ nội dung đã nhập (AC-05-18); chưa tin cậy →
// nút Bắt đầu tắt, mở màn tin cậy workflow ngay trong hộp thoại, tin cậy xong quay lại tạo được (AC-05-17).
import { ApiFailure, apiError, type WorkflowSummary } from '@aidev/contracts';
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
import { handleWorkflowTrust, ownTrustInfo, trustInfo } from './workflow-trust-fixture.ts';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const WEB = FAKE_PROJECT_IDS.webShop;
const REVIEW: WorkflowSummary = { ...FAKE_CHAT_WORKFLOW, id: 'review-x', title: 'Review X', source: 'project', input: { request: 'optional' } };

function setup(o: { untrusted?: boolean; bareFake?: boolean; own?: boolean } = {}) {
  const live = { hash: 'a'.repeat(64), untrusted: o.untrusted ?? false, hold: null as Promise<void> | null };
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, o.own ? { ...REVIEW, source: 'user' } : REVIEW], untrusted: () => live.untrusted, hash: () => live.hash });
  const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers, ...createFakeProjects().handlers, ...ns.handlers } });
  handleWorkflowTrust(engine, { info: o.own ? ownTrustInfo() : trustInfo(), onTrusted: () => (live.untrusted = false) });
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
    engine.handle('workflow.get', () => ({ workflow: trustInfo().workflow, source: 'project', hash: live.hash }));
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
    act(() => api?.open({ ...(o.own ? {} : { projectId: WEB }), workflowId: 'review-x' }));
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

describe('Workflow project chưa tin cậy (AC-05-17, F12 R2d)', () => {
  it('nút Bắt đầu tắt kèm lý do; mở màn tin cậy trong hộp thoại; tin cậy xong quay lại form, giữ nội dung, tạo được', async () => {
    const env = setup({ untrusted: true });
    await env.open();
    await env.user.type(request(), 'Xem lại PR');
    expect(await screen.findByText('Workflow của project chưa được tin cậy đúng nội dung này. Xem và tin cậy trước khi chạy.')).toBeTruthy();
    expect(start().getAttribute('aria-disabled')).toBe('true');
    await env.user.click(screen.getByRole('button', { name: 'Xem và tin cậy workflow' }));
    expect(await screen.findByRole('dialog', { name: 'Tin cậy workflow' })).toBeTruthy();
    expect(env.calls('workflow.trustInfo')).toEqual([{ projectId: WEB, id: 'review-x' }]);
    await env.user.click(await screen.findByRole('checkbox', { name: /Tôi đã đọc hết/ }));
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy workflow này' }));
    await screen.findByRole('dialog', { name: 'Session mới' });
    expect(request().value).toBe('Xem lại PR');
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.created).toHaveLength(1));
  });

  it('Xem trước nói đã tin cậy nhưng engine chặn (đồng đội vừa đổi) → trust_required kèm workflow → nút mở màn tin cậy workflow; Quay lại giữ nội dung', async () => {
    const env = setup();
    await env.open();
    await env.user.type(request(), 'Xem lại PR');
    await enabled();
    env.live.untrusted = true;
    await env.user.click(start());
    // Chỉ workflow chưa tin cậy (diff lệnh rỗng): nói về workflow, không đưa tới màn tin cậy lệnh của project.
    expect(await screen.findByText('Workflow của project chưa được tin cậy đúng nội dung này. Xem và tin cậy trước khi chạy.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mở màn tin cậy' })).toBeNull();
    await env.user.click(screen.getByRole('button', { name: 'Xem và tin cậy workflow' }));
    await env.user.click(await screen.findByRole('button', { name: 'Quay lại' }));
    await screen.findByRole('dialog', { name: 'Session mới' });
    expect(request().value).toBe('Xem lại PR');
    expect(env.created).toHaveLength(0);
  });

  it('AC-05-19 (UI): không đọc được workflow của project → nêu lý do, vẫn chọn được chat built-in và bắt đầu', async () => {
    const env = setup();
    env.engine.handle('workflow.list', (input) => {
      if (input.projectId !== undefined) throw new ApiFailure(apiError('not_found', 'fake', { reason: 'config_commit_not_found' }));
      return { items: [FAKE_CHAT_WORKFLOW] };
    });
    await env.open();
    expect(await screen.findByText('Không đọc được workflow của project (not_found).')).toBeTruthy();
    await env.user.click(await screen.findByRole('radio', { name: /Chat/ }));
    await env.user.type(request(), 'chào');
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.calls('session.create')[0]).toMatchObject({ workflowId: 'chat', projectId: WEB, expectedWorkflow: { source: 'built-in' } });
  });

  it('F05 R1: workflow mới của project (vừa fetch) hiện khi mở lại hộp thoại hoặc quay lại cửa sổ, không cần mở lại app', async () => {
    const env = setup();
    let items = [FAKE_CHAT_WORKFLOW];
    env.engine.handle('workflow.list', () => ({ items }));
    await env.open();
    await screen.findByRole('radio', { name: /Chat/ });
    expect(screen.queryByRole('radio', { name: /Review X/ })).toBeNull();
    items = [FAKE_CHAT_WORKFLOW, REVIEW];
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByRole('radio', { name: /Review X/ })).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Huỷ' }));
    items = [FAKE_CHAT_WORKFLOW, { ...REVIEW, title: 'Review Y' }];
    await env.open();
    expect(await screen.findByRole('radio', { name: /Review Y/ })).toBeTruthy();
  });
});

describe('Workflow của người dùng sửa ngoài app (F05 R2b, T-05-25)', () => {
  it('chưa xác nhận → nút Bắt đầu tắt, xem và tin cậy ngay trong hộp thoại, không cần project; xong thì tạo được', async () => {
    const env = setup({ own: true, untrusted: true });
    await env.open();
    expect(await screen.findByText(/^Workflow của bạn khác bản app lưu hay bạn xác nhận gần nhất/)).toBeTruthy();
    expect(start().getAttribute('aria-disabled')).toBe('true');
    await env.user.click(screen.getByRole('button', { name: 'Xem và tin cậy workflow' }));
    expect(await screen.findByText(/ví dụ vì file được sửa ngoài app/)).toBeTruthy();
    expect(env.calls('workflow.trustInfo')).toEqual([{ source: 'user', id: 'review-x' }]);
    await env.user.click(screen.getByRole('checkbox', { name: /Tôi đã đọc hết/ }));
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy workflow này' }));
    await enabled();
    expect(env.calls('workflow.trust')).toMatchObject([{ source: 'user', id: 'review-x', configSha: null, files: [{ kind: 'workflow', path: 'workflows/review-x.yaml' }, { kind: 'prompt', path: 'workflows/prompts/code.md' }] }]);
    await env.user.click(start());
    await waitFor(() => expect(env.calls('session.create')).toHaveLength(1));
  });
});
