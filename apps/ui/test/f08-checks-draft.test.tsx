// @vitest-environment jsdom
// T-08-31: "Đề xuất từ repo" ở tab Checks (F08 R12, R14; AC-08-14, AC-08-19 phần giao diện) trong khung thật với engine giả.
import type { ApiOutput } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { FAKE_CHECKS_MISSING, FAKE_PROPOSAL, createFakeChecks, type FakeChecksSeed } from '../src/screens/projects/fake-checks.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
const { webShop: WEB } = FAKE_PROJECT_IDS;
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });
const editor = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Nội dung checks.yaml' });
const rows = async () => within(await screen.findByRole('table', { name: 'Lệnh sẽ chạy' })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
const items = async (list: string) => within(await screen.findByRole('list', { name: list })).getAllByRole('listitem').map((i) => i.textContent);
const write = async (value: string) => fireEvent.change(await editor(), { target: { value } });

async function open(seed: FakeChecksSeed = {}, lng: 'vi' | 'ja' = 'vi') {
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: WEB, tab: 'checks' } }, lng);
  await renderInShell({ ...createFakeProjects().handlers, ...settings.handlers, ...createFakeChecks({ checks: () => FAKE_CHECKS_MISSING, ...seed }).handlers }, lng);
  await screen.findByRole('note');
  const user = userEvent.setup();
  return { user, propose: async () => user.click(await button('Đề xuất từ repo')) };
}

it('F08 R12: file đã có ở thư mục repo, hoặc có ở commit cấu hình mà sai → không có nút', async () => {
  for (const over of [{ inWorkdir: true }, { problem: 'invalid' as const }]) {
    await open({ checks: () => ({ ...FAKE_CHECKS_MISSING, ...over }) });
    expect(screen.queryByRole('button', { name: 'Đề xuất từ repo' })).toBeNull();
    cleanup();
  }
});

it('F08 R14: đang đọc repo → YAML, bảng lệnh kèm nguồn, ghi chú; focus không rơi ra ngoài', async () => {
  let finish: (v: ApiOutput<'project.proposeChecks'>) => void = () => {};
  await (await open({ propose: () => new Promise((resolve) => (finish = resolve)) })).propose();
  await screen.findByText('Đang đọc repo…');
  expect((await button('Đề xuất từ repo')).disabled).toBe(true);
  finish({ ...FAKE_PROPOSAL, notes: ['no_test_script'] });
  expect((await editor()).value).toBe(FAKE_PROPOSAL.yaml);
  expect((await rows()).slice(0, 2)).toEqual([
    ['unit · Chuẩn bị:pnpm install --frozen-lockfile', 'pnpm-lock.yaml'],
    ['unit · Chạy:pnpm test', 'package.json#scripts.test'],
  ]);
  expect(await items('Ghi chú')).toEqual(['Repo chưa có lệnh test.']);
  expect(document.activeElement).not.toBe(document.body);
});

it('F08 R14: lệnh đã sửa ghi "bạn sửa"; đổi tab không mất, Hoàn tác về bản đề xuất', async () => {
  const { user, propose } = await open();
  await propose();
  await write(FAKE_PROPOSAL.yaml.replace('pnpm test', 'pnpm test --ci'));
  await waitFor(async () => expect((await rows())[1]).toEqual(['unit · Chạy:pnpm test --ci', 'bạn sửa']));
  expect((await rows())[3]?.[1]).toBe('package.json#scripts.lint');
  await user.click(screen.getByRole('tab', { name: 'Tổng quan' }));
  await user.click(screen.getByRole('tab', { name: 'Checks chưa lưu' }));
  expect((await editor()).value).toContain('pnpm test --ci');
  await user.click(await button('Hoàn tác'));
  expect((await editor()).value).toBe(FAKE_PROPOSAL.yaml);
});

it('AC-08-19 (giao diện): lỗi ghi đúng dòng 3, 5, 7, vẫn sao chép được; sửa xong → hết lỗi', async () => {
  const { user, propose } = await open();
  await propose();
  const bad = 'schema: aidev/checks@1\nchecks:\n  unit: {\n    run: pnpm test\n    timeout: "abc"\n    retry_on_flaky: 1\n    colour: red\n';
  await write(bad);
  expect((await items('Bản nháp có 3 lỗi.')).map((x) => x?.split(':')[0])).toEqual(['Dòng 3', 'Dòng 5', 'Dòng 7']);
  expect(screen.queryByRole('table')).toBeNull();
  await user.click(await button('Sao chép'));
  expect(await navigator.clipboard.readText()).toBe(bad);
  await write(FAKE_PROPOSAL.yaml);
  expect(await rows()).toHaveLength(4);
  expect(screen.queryByText(/lỗi/)).toBeNull();
});

it('AC-08-14 (giao diện): không nhận ra repo → bản mẫu, ghi chú, nói rõ chưa có check nào', async () => {
  await (await open({ propose: () => ({ ...FAKE_PROPOSAL, yaml: 'schema: aidev/checks@1\nchecks:\n#  unit:\n', sources: [], notes: ['unrecognized'] }) })).propose();
  await screen.findByText('Bản nháp chưa có check nào.');
  expect(await items('Ghi chú')).toEqual(['App chưa nhận ra loại repo này.']);
  expect(screen.queryByRole('table')).toBeNull();
});

it('F08 R12, R14: engine không đề xuất được, hoặc không kiểm được bản nháp → báo lỗi', async () => {
  await (await open({ propose: 'internal' })).propose();
  await screen.findByText('Không đề xuất được (mã internal).');
  cleanup();
  await (await open()).propose();
  await write('#'.repeat(64 * 1024 + 1));
  await screen.findByText(/^Bản nháp lớn hơn 64 KB/);
  expect((await button('Chạy thử')).disabled).toBe(true);
});

it('NFR-10 (JA): phần đề xuất hiện bằng tiếng Nhật', async () => {
  const { user } = await open({}, 'ja');
  await user.click(await button('リポジトリから提案'));
  await screen.findByRole('table', { name: '実行するコマンド' });
});
