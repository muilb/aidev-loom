// @vitest-environment jsdom
// T-02-03 gắn khung: lệnh `session.new` (Ctrl+N, F16 R13) mở hộp thoại Session mới với project đang chọn (F02 R1);
// tạo xong → khung mở session ở màn Sessions (R8); lỗi `audit_unavailable` → Settings › Bảo mật (F12 R12b).
import { ApiFailure, apiError, type ApiError } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeNewSession } from '../src/dialogs/new-session/fake.ts';
import { createFakeChecks } from '../src/screens/projects/fake-checks.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

async function setup(opts: { auditDown?: boolean; fail?: ApiError } = {}) {
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: FAKE_PROJECT_IDS.api });
  const ns = createFakeNewSession();
  const handlers = { ...settings.handlers, ...createFakeProjects().handlers, ...createFakeAgents().handlers, ...createFakeChecks().handlers, ...ns.handlers };
  if (opts.auditDown) {
    handlers['session.create'] = () => {
      throw new ApiFailure(apiError('audit_unavailable', 'fake: audit', { reason: 'no_safe_storage' }));
    };
  }
  const { fail } = opts;
  if (fail) {
    handlers['session.create'] = () => {
      throw new ApiFailure(fail);
    };
  }
  const env = await renderInShell(handlers);
  const user = userEvent.setup();
  await user.keyboard('{Control>}n{/Control}');
  const dialog = await screen.findByRole('dialog', { name: 'Session mới' });
  await screen.findByRole('radio', { name: /Chat/ });
  return { ...env, settings, ns, user, dialog };
}

describe('Hộp thoại Session mới trong khung (T-02-03)', () => {
  it('F02 R1, R8, F16 R13: Ctrl+N mở với project đang chọn; tạo xong → mở session ở màn Sessions', async () => {
    const env = await setup();
    const project = within(env.dialog).getByRole('combobox', { name: 'Project' });
    expect((project as HTMLSelectElement).selectedOptions[0]?.textContent).toBe('api');
    await env.user.type(within(env.dialog).getByRole('textbox', { name: /Yêu cầu/ }), 'xin chào{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const created = env.ns.created[0];
    expect(created?.projectId).toBe(FAKE_PROJECT_IDS.api);
    await waitFor(() => expect(env.settings.current().ui).toMatchObject({ lastScreen: 'sessions', sessions: { openSessionId: created?.id } }));
  });

  it('F12 R12b: lỗi audit_unavailable khi tạo → nút mở Settings › Bảo mật, hộp thoại đóng', async () => {
    const env = await setup({ auditDown: true });
    await env.user.type(within(env.dialog).getByRole('textbox', { name: /Yêu cầu/ }), 'xin chào{Enter}');
    // Tạo nền lỗi → hộp thoại mở lại kèm lỗi.
    await env.user.click(await screen.findByRole('button', { name: 'Mở Settings › Bảo mật' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('heading', { name: 'Bảo mật' })).toBeTruthy();
    expect(await screen.findByText('Mức A — Hậu kiểm: agent có quyền như tài khoản Windows của bạn')).toBeTruthy();
  });

  it('F02 R7, F08 R12: repo chưa có checks.yaml → nói rõ, nút mở tab Checks của đúng project', async () => {
    const env = await setup({ fail: apiError('validation_failed', 'fake', { fieldErrors: { 'steps.1.with.checks': 'checks_missing' } }) });
    await env.user.type(within(env.dialog).getByRole('textbox', { name: /Yêu cầu/ }), 'xin chào{Enter}');
    expect((await screen.findByRole('alert')).textContent).toMatch(/chưa có \.aidev\/checks\.yaml/);
    await env.user.click(screen.getByRole('button', { name: 'Mở tab Checks' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Đề xuất từ repo' })).toBeTruthy();
    await waitFor(() => expect(env.settings.current().ui).toMatchObject({ projects: { projectId: FAKE_PROJECT_IDS.api, tab: 'checks' } }));
  });

  it('F02 R7: lỗi khác của tham số checks → không có nút mở tab Checks', async () => {
    const env = await setup({ fail: apiError('validation_failed', 'fake', { fieldErrors: { 'steps.1.with.checks.1': 'check_unknown: lint' } }) });
    await env.user.type(within(env.dialog).getByRole('textbox', { name: /Yêu cầu/ }), 'xin chào{Enter}');
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Mở tab Checks' })).toBeNull();
  });
});
