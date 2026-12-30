// @vitest-environment jsdom
// T-08-32: Chạy thử bản nháp ở tab Checks (F08 R7, R15; AC-08-14, 15, 16, 19 phần giao diện) trong khung thật với engine giả.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type CheckRunResult } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { FAKE_CHECKS_CONFIG_SHA, FAKE_CHECKS_MISSING, FAKE_PROPOSAL, createFakeChecks, fakeCheckDraft, type FakeChecksSeed } from '../src/screens/projects/fake-checks.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
const { webShop: WEB } = FAKE_PROJECT_IDS;
type RunInput = ApiParsedInput<'project.selfTestChecks'>;
const EDITED = `${FAKE_PROPOSAL.yaml}# sửa\n`;
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });
const editor = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Nội dung checks.yaml' });
const write = async (value: string) => fireEvent.change(await editor(), { target: { value } });
const enabled = (name: string) => waitFor(async () => expect((await button(name)).disabled).toBe(false));
const row = (name: string, status: CheckRunResult['status']): CheckRunResult => ({ name, status, exitCode: status === 'passed' ? 0 : 2, durationMs: 1000, summary: null, findings: [], outputPath: 'x.log', cached: false, flaky: false });

/** Mở tab, bấm Đề xuất, trả hàm mở hộp xác nhận. */
async function draft(selfTest?: (input: RunInput) => ApiOutput<'project.selfTestChecks'> | Promise<ApiOutput<'project.selfTestChecks'>>, over: object = {}, seed: FakeChecksSeed = {}) {
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: WEB, tab: 'checks' } });
  const checks = createFakeChecks({ checks: () => FAKE_CHECKS_MISSING, ...(selfTest && { selfTest }), ...seed });
  await renderInShell({ ...createFakeProjects().handlers, ...settings.handlers, ...checks.handlers, ...over });
  const user = userEvent.setup();
  await user.click(await button('Đề xuất từ repo'));
  const ask = async () => {
    await enabled('Chạy thử');
    await user.click(await button('Chạy thử'));
    return screen.findByRole('alertdialog', { name: 'Chạy thử bản nháp?' });
  };
  return { user, ask, confirm: async () => user.click(within(await ask()).getByRole('button', { name: 'Chạy thử' })) };
}

it('AC-08-15 (INV-21, giao diện): hộp liệt kê đủ lệnh kèm nhãn; Huỷ → không chạy; xác nhận → chạy đúng bản đã hiện; bấm lại → hỏi lại', async () => {
  const run = vi.fn((i: RunInput): ApiOutput<'project.selfTestChecks'> => ({ headSha: i.draft?.configSha ?? '', results: [row('unit', 'passed'), row('lint', 'passed')] }));
  const { user, ask, confirm } = await draft(run);
  const yaml = FAKE_PROPOSAL.yaml.replace('pnpm run lint', '.\\gradlew.bat test\u200b');
  await write(yaml);
  const box = await ask();
  const items = within(within(box).getByRole('list', { name: 'Lệnh sẽ chạy' })).getAllByRole('listitem').filter((i) => i.parentElement?.closest('li') === null).map((i) => i.textContent);
  expect(items).toHaveLength(4);
  expect(items[1]).toBe('unit · Chạy:pnpm testChạy script của repo: test (package.json)vitest runTối đa 900 giây');
  expect(items[3]).toBe('lint · Chạy:.\\gradlew.bat test⟨U+200B⟩Chạy file của repo: gradlew.batTối đa 900 giây');
  expect(box.textContent).toContain('Các lệnh này sẽ chạy trên máy bạn');
  within(box).getByText('Kiểm tra nào cũng chạy code của repo ở commit bbbbbbb.');
  await user.click(within(box).getByRole('button', { name: 'Huỷ' }));
  expect(run).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(await button('Chạy thử'));
  await confirm();
  const result = await screen.findByRole('region', { name: 'Kết quả chạy thử' });
  expect(within(result).getAllByRole('listitem')).toHaveLength(2);
  expect(run.mock.calls.map(([i]) => i)).toEqual([{ projectId: WEB, draft: { yaml, confirmedHash: fakeCheckDraft(yaml).draftHash, configSha: FAKE_CHECKS_CONFIG_SHA } }]);
  expect(document.activeElement).not.toBe(document.body);
  await ask();
  expect(run).toHaveBeenCalledTimes(1);
});

it('AC-08-16 (giao diện): engine báo đã đổi → nói chưa chạy gì, đọc lại commit cấu hình; lần sau xác nhận với commit mới', async () => {
  let sha = FAKE_CHECKS_CONFIG_SHA;
  const seen: (string | undefined)[] = [];
  const { confirm } = await draft((i) => {
    seen.push(i.draft?.configSha);
    if (i.draft?.configSha === sha) return { headSha: sha, results: [row('unit', 'passed')] };
    throw new ApiFailure(apiError('conflict', 'đổi'));
  }, {}, { checks: () => ({ ...FAKE_CHECKS_MISSING, configSha: sha }) });
  await write(EDITED);
  sha = 'c'.repeat(40);
  await confirm();
  await screen.findByText(/chưa chạy lệnh nào/);
  expect((await editor()).value).toContain('# sửa');
  await screen.findByText('ccccccc');
  await confirm();
  await screen.findByText('Kết quả chạy thử ở commit ccccccc.');
  expect(seen).toEqual([FAKE_CHECKS_CONFIG_SHA, sha]);
});

it('F08 R15: lỗi máy tách khỏi lỗi bản nháp, check chưa chạy được nêu tên; sửa bản nháp → nói kết quả đã cũ', async () => {
  const { confirm } = await draft((i) => ({ headSha: i.draft?.configSha ?? '', results: [row('unit', 'env_error')] }));
  await confirm();
  await screen.findByText('unit: lỗi của máy (thiếu chương trình hoặc môi trường hỏng), không phải lỗi của bản nháp.');
  await screen.findByText('Chưa chạy: lint.');
  await write(EDITED);
  await screen.findByText(/Bản nháp đã sửa sau lần chạy này\./);
});

it('F08 R7, R15: đang chạy → có nút Dừng, còn cả khi đổi tab rồi quay lại; dừng xong → check đã huỷ', async () => {
  let finish: (v: ApiOutput<'project.selfTestChecks'>) => void = () => {};
  const cancel = vi.fn(() => (finish({ headSha: FAKE_CHECKS_CONFIG_SHA, results: [row('unit', 'cancelled')] }), { cancelled: true }));
  const { user, confirm } = await draft(() => new Promise((resolve) => (finish = resolve)), { 'project.cancelSelfTest': cancel });
  await confirm();
  expect((await button('Chạy thử')).disabled).toBe(true);
  await user.click(screen.getByRole('tab', { name: 'Tổng quan' }));
  await user.click(screen.getByRole('tab', { name: 'Checks' }));
  await user.click(await button('Dừng'));
  expect(cancel).toHaveBeenCalledWith({ projectId: WEB });
  await screen.findByText('Chưa chạy: lint.');
  expect(screen.queryByRole('button', { name: 'Dừng' })).toBeNull();
});

it('AC-08-14, AC-08-19 (nút Chạy thử): chưa có check hoặc có lỗi → tắt; bấm số dòng → chọn đúng dòng; sửa xong → bật lại', async () => {
  const { user } = await draft();
  await enabled('Chạy thử');
  await write('schema: aidev/checks@1\nchecks:\n');
  await screen.findByText('Bản nháp chưa có check nào.');
  expect((await button('Chạy thử')).disabled).toBe(true);
  await write(FAKE_PROPOSAL.yaml.replace('900', 'abc'));
  await user.click(await button('Dòng 6'));
  const el = await editor();
  expect(document.activeElement).toBe(el);
  expect(el.value.slice(el.selectionStart, el.selectionEnd)).toBe('    timeout: abc');
  expect((await button('Chạy thử')).disabled).toBe(true);
  await write(FAKE_PROPOSAL.yaml);
  await enabled('Chạy thử');
});

it('F08 R14: không kiểm được bản nháp → có nút Thử lại', async () => {
  let broken = true;
  const fail = () => { throw new ApiFailure(apiError('internal', 'hỏng')); };
  const { user } = await draft(undefined, { 'project.checkDraft': ({ yaml }: { yaml: string }) => (broken ? fail() : fakeCheckDraft(yaml)) });
  await screen.findByText('Không kiểm được bản nháp (mã internal).');
  expect((await button('Chạy thử')).disabled).toBe(true);
  broken = false;
  await user.click(await button('Thử lại'));
  await enabled('Chạy thử');
});

it('F08 R15: hộp hiện đủ thiết lập cạnh từng lệnh, biến môi trường của cache và thư mục giữ lại', async () => {
  const { ask } = await draft();
  await write(FAKE_PROPOSAL.yaml.replace('timeout: 900', 'timeout: 120\n    exclusive: db\n    continue_on_fail: true\n    retry_on_flaky: 2') + 'shared_cache: {npm_config_cache: npm, PIP_CACHE_DIR: pip}\n');
  const box = await ask();
  const settings = (name: string) => within(within(box).getByRole('list', { name })).getAllByRole('listitem').map((i) => i.textContent);
  expect(settings('Tuỳ chọn của pnpm test')).toEqual(['Tối đa 120 giây', 'Không đạt vẫn chạy check sau', 'Chạy lại tối đa 2 lần nếu chập chờn', 'Không chạy cùng lúc với check khác trong nhóm db']);
  expect(settings('Tuỳ chọn của pnpm run lint')).toEqual(['Tối đa 900 giây']);
  expect(within(box).getAllByRole('list', { name: 'Tuỳ chọn của pnpm install --frozen-lockfile' }).map((l) => l.textContent)).toEqual(['Tối đa 120 giây', 'Tối đa 900 giây']);
  expect(settings('Cache dùng chung (shared_cache)')).toEqual(['npm_config_cache → <thư mục aidev>/cache/<project>/npm', 'PIP_CACHE_DIR → <thư mục aidev>/cache/<project>/pip']);
  expect(settings('Thư mục giữ lại trong worktree (cache_dirs)')).toEqual(['node_modules']);
});

it.each([['không có thiết lập', undefined], ['thiếu một check', { checks: [], sharedCache: {}, cacheDirs: [] }]])('F08 R15: engine trả %s → không cho chạy thử, nói lý do', async (_, file) => {
  await draft(undefined, { 'project.checkDraft': ({ yaml }: { yaml: string }) => ({ ...fakeCheckDraft(yaml), file }) });
  await screen.findByText('Bản aidev này chưa cho xem đủ thiết lập của lệnh nên chưa chạy thử được.');
  expect((await button('Chạy thử')).disabled).toBe(true);
});
