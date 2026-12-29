// @vitest-environment jsdom
// T-05-15: lối vào màn tin cậy workflow (F12 R2d, INV-21, INV-10) từ màn Workflows và tab Workflows của project, không chỉ từ hộp
// thoại Session mới. Workflow của project hiện trạng thái tin cậy ở commit cấu hình và nút mở màn tin cậy; màn tin cậy là
// `WorkflowTrustPanel` (đánh dấu đã đọc, gửi đúng bản đang hiện); tin cậy xong thì trạng thái cập nhật.
import { ApiFailure, apiError, workflowTrustFiles, type AppSettings, type WorkflowSummary } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_FIX_TICKET_WORKFLOW } from '../src/dialogs/new-session/fake.ts';
import type { FakeEngine, FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { createFakeWorkflows } from '../src/screens/workflows/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';
import { TRUST_SHA, handleWorkflowTrust, trustInfo } from './workflow-trust-fixture.ts';

afterEach(cleanup);

const { webShop: WEB } = FAKE_PROJECT_IDS;
const REVIEW: WorkflowSummary = { ...FAKE_FIX_TICKET_WORKFLOW, source: 'project', id: 'review-x', title: 'Review X' };

type Ui = Partial<Pick<AppSettings['ui'], 'lastScreen' | 'projects' | 'workflows'>>;
const ON_SCREEN: Ui = { lastScreen: 'workflows', workflows: { projectId: WEB, workflow: { source: 'project', id: 'review-x' } } };
const ON_TAB: Ui = { lastScreen: 'projects', projects: { projectId: WEB, tab: 'workflows' } };

async function open(ui: Ui, { lng = 'vi', over = {} }: { lng?: 'vi' | 'ja'; over?: FakeHandlers } = {}) {
  await Promise.all([import('../src/screens/workflows/index.tsx'), import('../src/screens/projects/index.tsx')]);
  const projects = createFakeProjects([fakeProject({ id: WEB, name: 'web-shop', path: 'D:\\repos\\web shop' })]);
  const settings = seededSettings({ selectedProjectId: WEB, ...ui }, lng);
  // Handler tin cậy có ngay từ đầu: màn gọi `workflow.trustInfo` ngay khi danh sách đọc xong.
  const state = { info: trustInfo() };
  const trust: FakeHandlers = {};
  handleWorkflowTrust({ handle: (name: keyof FakeHandlers, fn: never) => void (trust[name] = fn) } as unknown as FakeEngine, state);
  const env = await renderInShell({ ...projects.handlers, ...settings.handlers, ...createFakeWorkflows({ project: () => [REVIEW] }).handlers, ...trust, ...over }, lng);
  const calls = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { ...env, state, calls, user: userEvent.setup() };
}

const trustButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Tin cậy workflow này' });
const readBox = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /Tôi đã đọc hết/ });
const UNTRUSTED = '⚠ Chưa tin cậy, hoặc đã đổi từ lần tin cậy trước: session chưa chạy được workflow này.';
const TRUSTED = '✓ Đã tin cậy đúng nội dung ở commit cấu hình.';

describe('Màn Workflows: lối vào màn tin cậy (T-05-15)', () => {
  it('F12 R2d, INV-21: workflow của project chưa tin cậy → trạng thái + nút; tin cậy gửi đúng bản đang hiện, sau đó trạng thái cập nhật', async () => {
    const env = await open(ON_SCREEN);
    const article = await screen.findByRole('article', { name: 'Review X' });
    expect(await within(article).findByText(UNTRUSTED)).toBeTruthy();
    expect(env.calls('workflow.trustInfo')).toEqual([{ projectId: WEB, id: 'review-x' }]);
    await env.user.click(within(article).getByRole('button', { name: 'Xem và tin cậy' }));
    // Màn tin cậy thay khung xem trước, không tự đặt focus vào ô "đã đọc" hay nút Tin cậy (Enter không tin cậy hộ).
    await within(article).findByRole('region', { name: 'File lệnh mà prompt gọi' });
    expect(within(article).queryByRole('table', { name: 'Các bước' })).toBeNull();
    expect([readBox(), trustButton()]).not.toContain(document.activeElement);
    // INV-10: chưa đánh dấu đã đọc thì chưa tin cậy được.
    expect(trustButton().disabled).toBe(true);
    await env.user.click(readBox());
    await waitFor(() => expect(trustButton().disabled).toBe(false));
    await env.user.click(trustButton());
    expect(env.calls('workflow.trust')).toEqual([{ projectId: WEB, id: 'review-x', configSha: TRUST_SHA, files: workflowTrustFiles(trustInfo()) }]);
    // Đóng màn tin cậy, trạng thái mới, khung xem trước quay lại, focus về khung của workflow.
    expect(await within(article).findByText(TRUSTED)).toBeTruthy();
    expect(within(article).queryByRole('checkbox')).toBeNull();
    await within(article).findByRole('table', { name: 'Các bước' });
    expect(document.activeElement).toBe(article);
    expect(within(article).getByRole('button', { name: 'Xem nội dung đã tin cậy' })).toBeTruthy();
  });

  it('Quay lại → đóng màn tin cậy, không tin cậy gì; workflow built-in không có trạng thái tin cậy', async () => {
    const env = await open(ON_SCREEN);
    const article = await screen.findByRole('article', { name: 'Review X' });
    await env.user.click(await within(article).findByRole('button', { name: 'Xem và tin cậy' }));
    await env.user.click(await within(article).findByRole('button', { name: 'Quay lại' }));
    expect(await within(article).findByText(UNTRUSTED)).toBeTruthy();
    expect(env.calls('workflow.trust')).toEqual([]);
    const before = env.calls('workflow.trustInfo').length;
    await env.user.click(within(screen.getByRole('region', { name: 'built-in' })).getByRole('button', { name: /^Chat/ }));
    const chat = await screen.findByRole('article', { name: 'Chat' });
    await within(chat).findByRole('table', { name: 'Các bước' });
    expect(within(chat).queryByRole('button', { name: /tin cậy/ })).toBeNull();
    expect(env.calls('workflow.trustInfo')).toHaveLength(before);
  });

  it('không đọc được trạng thái → nêu mã lỗi, vẫn mở được màn tin cậy', async () => {
    const env = await open(ON_SCREEN, { over: { 'workflow.trustInfo': () => { throw new ApiFailure(apiError('internal', 'x')); } } });
    const article = await screen.findByRole('article', { name: 'Review X' });
    expect(await within(article).findByText('Không đọc được trạng thái tin cậy (mã internal).')).toBeTruthy();
    await env.user.click(within(article).getByRole('button', { name: 'Xem và tin cậy' }));
    expect(await within(article).findByRole('alert')).toBeTruthy();
    expect(trustButton().disabled).toBe(true);
  });
});

describe('Tab Workflows của project: lối vào màn tin cậy (T-05-15)', () => {
  it('F12 R2d, INV-21: mỗi dòng có trạng thái + nút; màn tin cậy mở trong tab; tin cậy xong quay lại danh sách với trạng thái mới', async () => {
    const env = await open(ON_TAB);
    const panel = await screen.findByRole('tabpanel', { name: 'Workflows' });
    const item = (await within(panel).findByRole('button', { name: /review-x/ })).closest('li') as HTMLElement;
    expect(await within(item).findByText(UNTRUSTED)).toBeTruthy();
    await env.user.click(within(item).getByRole('button', { name: 'Xem và tin cậy' }));
    await within(panel).findByRole('region', { name: 'Các bước' });
    expect(within(panel).queryByRole('button', { name: /review-x/ })).toBeNull();
    expect([readBox(), trustButton()]).not.toContain(document.activeElement);
    await env.user.click(readBox());
    await waitFor(() => expect(trustButton().disabled).toBe(false));
    await env.user.click(trustButton());
    expect(await within(panel).findByText(TRUSTED)).toBeTruthy();
    expect(env.calls('workflow.trust')).toEqual([{ projectId: WEB, id: 'review-x', configSha: TRUST_SHA, files: workflowTrustFiles(trustInfo()) }]);
    expect(within(panel).getByRole('button', { name: /review-x/ })).toBeTruthy();
    expect(document.activeElement).toBe(panel.firstElementChild);
  });

  it('tiếng Nhật: trạng thái và nút có chuỗi JA', async () => {
    await open(ON_TAB, { lng: 'ja' });
    const panel = await screen.findByRole('tabpanel', { name: 'ワークフロー' });
    expect(await within(panel).findByText('⚠ 未信頼、または前回の信頼後に変更されています。このワークフローはまだセッションで実行できません。')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: '確認して信頼する' })).toBeTruthy();
  });
});
