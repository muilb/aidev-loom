// @vitest-environment jsdom
// T-08-33: Lưu bản nháp vào thư mục repo và ba việc còn lại (F08 R16; AC-08-17 phần giao diện) trong khung thật với engine giả.
import { ApiFailure, apiError, type ApiErrorCode, type ApiOutput } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { FAKE_CHECKS_MISSING, FAKE_PROPOSAL, createFakeChecks, fakeCheckDraft, type FakeChecksSeed } from '../src/screens/projects/fake-checks.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
const { webShop: WEB } = FAKE_PROJECT_IDS;
const SAVE = 'Lưu vào thư mục repo';
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });
const editor = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Nội dung checks.yaml' });
const write = async (value: string) => fireEvent.change(await editor(), { target: { value } });
const enabled = () => waitFor(async () => expect((await button(SAVE)).disabled).toBe(false));

async function open(seed: FakeChecksSeed = {}, over: object = {}) {
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: WEB, tab: 'checks' } });
  const { handlers } = createFakeChecks({ checks: () => FAKE_CHECKS_MISSING, ...seed });
  const save = vi.fn(handlers['project.writeChecksDraft']);
  await renderInShell({ ...createFakeProjects().handlers, ...settings.handlers, ...handlers, 'project.writeChecksDraft': save, ...over });
  await screen.findByRole('note');
  return { user: userEvent.setup(), save };
}
async function draft(seed: FakeChecksSeed = {}, over: object = {}) {
  const env = await open(seed, over);
  await env.user.click(await button('Đề xuất từ repo'));
  await enabled();
  return env;
}

it('AC-08-17: lưu đúng chữ đang ở ô sửa → ba việc còn lại, hết nút Đề xuất và bản chưa lưu; focus về đó', async () => {
  const { user, save } = await draft();
  const yaml = `${FAKE_PROPOSAL.yaml}# ghi chú\n`;
  await write(yaml);
  await enabled();
  await user.click(await button(SAVE));
  const steps = await screen.findByRole('list', { name: 'Ba việc còn lại' });
  expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
  expect(save.mock.calls).toEqual([[{ projectId: WEB, yaml, draftHash: fakeCheckDraft(yaml).draftHash }]]);
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Nội dung checks.yaml' })).toBeNull());
  expect(screen.queryByRole('button', { name: 'Đề xuất từ repo' })).toBeNull();
  expect(screen.getByRole('tab', { name: 'Checks' })).toBeTruthy();
  expect(document.activeElement).toBe(steps.parentElement);
  await user.click(within(steps).getByRole('button', { name: 'Mở tab Tổng quan' }));
  await button('Fetch lại');
});

it('F08 R16: mở lại tab khi file đã ở thư mục repo → ba việc còn lại, không giành focus', async () => {
  await open({ checks: () => ({ ...FAKE_CHECKS_MISSING, inWorkdir: true }) });
  const steps = await screen.findByRole('list', { name: 'Ba việc còn lại' });
  expect(document.activeElement).not.toBe(steps.parentElement);
});

it('F08 R14, R16: bản nháp có lỗi hoặc chưa có check → không lưu được', async () => {
  await draft();
  for (const yaml of ['schema: aidev/checks@1\n', FAKE_PROPOSAL.yaml.replace('900', 'abc')]) {
    await write(yaml);
    await waitFor(async () => expect((await button(SAVE)).disabled).toBe(true));
  }
});

it('F08 R15, R16: đang Chạy thử → chưa lưu được, để còn nút Dừng', async () => {
  let finish: (v: ApiOutput<'project.selfTestChecks'>) => void = () => {};
  const { user } = await draft({ selfTest: () => new Promise((resolve) => (finish = resolve)) });
  await user.click(await button('Chạy thử'));
  await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Chạy thử' }));
  await button('Dừng');
  expect((await button(SAVE)).disabled).toBe(true);
  finish({ headSha: FAKE_PROPOSAL.configSha, results: [] });
  await enabled();
});

it.each<[ApiErrorCode, string | undefined, RegExp]>([
  ['conflict', 'checks_exists', /^Chưa ghi gì: thư mục repo đã có \.aidev\/checks\.yaml\. File đó vẫn nguyên\.$/],
  ['conflict', 'checks_dir_linked', /^Chưa ghi gì: \.aidev trong thư mục repo là liên kết hoặc là một file/],
  ['invalid_input', 'draft_invalid', /^Chưa ghi gì: bản nháp có lỗi hoặc chưa có check nào\.$/],
  ['conflict', 'draft_changed', /^Chưa ghi gì: bản nháp vừa đổi\. Xem lại rồi lưu\.$/],
  ['conflict', undefined, /^Không lưu được \(mã conflict\)/],
  ['internal', undefined, /^Không lưu được \(mã internal\)/],
])('AC-08-17: bị từ chối (%s, %s) → nêu đúng lý do, bản đang sửa còn nguyên', async (code, reason, text) => {
  const { user } = await draft({}, { 'project.writeChecksDraft': () => { throw new ApiFailure(apiError(code, 'hỏng', reason === undefined ? {} : { reason })); } });
  const yaml = `${FAKE_PROPOSAL.yaml}# giữ\n`;
  await write(yaml);
  await enabled();
  await user.click(await button(SAVE));
  expect((await screen.findByRole('alert')).textContent).toMatch(text);
  expect((await editor()).value).toBe(yaml);
  expect(screen.queryByRole('list', { name: 'Ba việc còn lại' })).toBeNull();
});
