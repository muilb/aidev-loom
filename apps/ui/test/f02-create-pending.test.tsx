// @vitest-environment jsdom
// T-02-13: bấm Bắt đầu là sang màn của session ngay (F02 R8), không chờ `session.create` hay việc nhớ workflow (AC-02-09).
import { ApiFailure, apiError, type ApiOutput } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeNewSession } from '../src/dialogs/new-session/fake.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const REQUEST = 'xin chào\ndòng hai';

/** Khung mở ở màn Projects, project `api` đang chọn; `session.create` chờ tới khi test gọi `answer` / `refuse`. */
async function setup() {
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: FAKE_PROJECT_IDS.api });
  const ns = createFakeNewSession();
  const env = await renderInShell({ ...settings.handlers, ...createFakeProjects().handlers, ...createFakeAgents().handlers, ...ns.handlers });
  const waiting: { answer(): void; refuse(e: ApiFailure): void }[] = [];
  env.engine.handle('session.create', (input) =>
    new Promise<ApiOutput<'session.create'>>((resolve, reject) => {
      waiting.push({ answer: () => resolve(ns.handlers['session.create']?.(input) as ApiOutput<'session.create'>), refuse: reject });
    }));
  const user = userEvent.setup();
  const open = async () => {
    await user.keyboard('{Control>}n{/Control}');
    const box = await screen.findByRole('textbox', { name: /Yêu cầu/ });
    await screen.findByRole('radio', { name: /Chat/ });
    return box;
  };
  /** Mở hộp thoại, gõ yêu cầu, chờ nút Bắt đầu sẵn sàng. */
  const fill = async () => {
    const box = await open();
    await user.type(box, 'xin chào{Shift>}{Enter}{/Shift}dòng hai');
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    return box;
  };
  const submit = async () => {
    await user.type(await fill(), '{Enter}');
    await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
  };
  return { ...env, settings, ns, user, open, fill, submit, waiting };
}

const start = () => screen.getByRole('button', { name: /Bắt đầu/ });
const creating = () => screen.queryByText(/Đang tạo session/);
const activeScreen = () => document.querySelector('.shell-iconbar-button[aria-current="page"]')?.getAttribute('data-screen');
const heading = () => within(document.querySelector('.shell-screen[data-screen="sessions"]') as HTMLElement).findByRole('heading', { level: 2, name: 'xin chào' });

describe('Bấm Bắt đầu là sang màn session (T-02-13)', () => {
  it('F02 R8: engine chưa trả lời → hộp thoại đã đóng, màn Sessions hiện tiêu đề, yêu cầu và "Đang tạo session"; tạo xong → thành session đó', async () => {
    const env = await setup();
    await env.submit();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(activeScreen()).toBe('sessions');
    await heading();
    expect(creating()).toBeTruthy();
    expect(screen.getByText(REQUEST, { normalizer: (s) => s })).toBeTruthy();
    // Id tạm không được lưu làm session đang mở.
    await waitFor(() => expect(env.settings.current().ui.lastScreen).toBe('sessions'));
    expect(env.settings.current().ui.sessions).toEqual({ view: 'empty', openSessionId: null });

    await act(async () => env.waiting[0]?.answer());
    await waitFor(() => expect(creating()).toBeNull());
    await heading();
    const id = env.ns.created[0]?.id;
    await waitFor(() => expect(env.settings.current().ui.sessions).toEqual({ view: 'session', openSessionId: id }));
  });

  it.each([
    ['không trả lời', () => new Promise<never>(() => {})],
    ['lỗi', () => Promise.reject(new ApiFailure(apiError('internal', 'fake: settings')))],
  ])('AC-02-09: lưu workflow dùng lần trước %s → session vẫn mở ngay', async (_, handler) => {
    const env = await setup();
    env.engine.handle('settings.update', handler);
    await env.submit();
    await act(async () => env.waiting[0]?.answer());
    await waitFor(() => expect(creating()).toBeNull());
    await heading();
    expect(await screen.findByRole('textbox', { name: 'Tin nhắn' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('F02 R8, F16 R4: sang màn khác trong lúc tạo → ở yên màn đó; quay lại Sessions thì thấy session', async () => {
    const env = await setup();
    await env.submit();
    await env.user.click(screen.getByRole('button', { name: 'Projects' }));
    await act(async () => env.waiting[0]?.answer());
    await waitFor(() => expect(env.settings.current().ui.lastWorkflow).toEqual({ [FAKE_PROJECT_IDS.api]: 'chat' }));
    expect(activeScreen()).toBe('projects');
    await env.user.click(screen.getByRole('button', { name: 'Sessions' }));
    await heading();
    expect(creating()).toBeNull();
  });

  it('F02 R7, R8: không tạo được → về màn trước đó, hộp thoại mở lại với nội dung đã nhập và lỗi; sửa rồi tạo lại được', async () => {
    const env = await setup();
    await env.submit();
    await act(async () => env.waiting[0]?.refuse(new ApiFailure(apiError('validation_failed', 'fake', { reason: 'base_unavailable' }))));
    const dlg = within(await screen.findByRole('dialog', { name: 'Session mới' }));
    expect(activeScreen()).toBe('projects');
    expect((await dlg.findByRole('alert')).textContent).toMatch(/^Không xác định được commit base/);
    expect(dlg.getByRole<HTMLTextAreaElement>('textbox', { name: /Yêu cầu/ }).value).toBe(REQUEST);
    expect(dlg.getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe(FAKE_PROJECT_IDS.api);
    await waitFor(() => expect(dlg.getByRole('button', { name: /Bắt đầu/ }).getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(dlg.getByRole('button', { name: /Bắt đầu/ }));
    await waitFor(() => expect(env.waiting).toHaveLength(2));
    await act(async () => env.waiting[1]?.answer());
    await heading();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['Enter', (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter' })],
    ['Ctrl+Enter', (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })],
    ['nút Bắt đầu', () => fireEvent.click(start())],
  ])('F02 R8 (T-02-14): %s hai lần trước khi giao diện kịp vẽ lại → chỉ tạo một session', async (_, press) => {
    const env = await setup();
    const box = await env.fill();
    await act(async () => {
      press(box);
      press(box);
    });
    await waitFor(() => expect(env.waiting).toHaveLength(1));
    await act(async () => env.waiting[0]?.answer());
    await heading();
    expect(creating()).toBeNull();
    expect(env.waiting).toHaveLength(1);
  });

  it('không tạo được khi đang gõ session khác → giữ hộp thoại đang mở, đóng nó thì mới mở lại nội dung bị lỗi', async () => {
    const env = await setup();
    await env.submit();
    await env.user.type(await env.open(), 'việc khác');
    await act(async () => env.waiting[0]?.refuse(new ApiFailure(apiError('validation_failed', 'fake', { reason: 'base_unavailable' }))));
    const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /Yêu cầu/ });
    expect(box().value).toBe('việc khác');
    expect(screen.queryByText(/^Không xác định được commit base/)).toBeNull();
    await env.user.keyboard('{Escape}');
    await screen.findByText(/^Không xác định được commit base/);
    expect(box().value).toBe(REQUEST);
  });
});
