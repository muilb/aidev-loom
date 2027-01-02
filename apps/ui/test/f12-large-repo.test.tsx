// @vitest-environment jsdom
// T-12-32: tab Repo lớn (F12 R3d, F10 R1d, R9) trên engine giả, gắn trong khung thật.
import { ApiFailure, apiError, CLEANUP_DEFAULT_DAYS, CLEANUP_LIMITS } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeCleanup, type FakeCleanupSeed } from '../src/screens/projects/fake-cleanup.ts';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const ENDED = Date.UTC(2026, 9, 1, 9);
const SHA = { a: 'a'.repeat(40), b: 'b'.repeat(40), c: 'c'.repeat(40) };
const SID = '01JF0000000000000000000009';
const payload = (durationMs: number) => ({
  path: 'D:\\aidev\\worktrees\\s9',
  branch: 'aidev/dev/9-s9',
  baseSha: SHA.a,
  baseBranch: 'main',
  baseRef: 'origin/main',
  durationMs,
});
const lastCreated = () => screen.getByText('Worktree tạo gần nhất').nextElementSibling?.textContent;

async function setup(seed: FakeCleanupSeed = {}, over: FakeHandlers = {}) {
  const store = createFakeProjects();
  const fake = createFakeCleanup(seed);
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: FAKE_PROJECT_IDS.webShop, tab: 'large-repo' } });
  const { engine } = await renderInShell({ ...store.handlers, ...settings.handlers, ...fake.handlers, ...over });
  await screen.findByRole('tab', { name: 'Repo lớn', selected: true });
  return { store, fake, engine, user: userEvent.setup() };
}

const branch = (name: string, sha: string, pr: 'merged' | 'closed' | 'none' = 'merged') => ({
  branch: `aidev/dev/${name}`,
  sha,
  pr,
  sessionId: null,
  sessionEndedAt: pr === 'none' ? ENDED : null,
});

describe('Tab Repo lớn (T-12-32, F12 R3d)', () => {
  it('F12 R3d: sparse → cảnh báo extensions.worktreeConfig; Lưu gửi danh sách thư mục, xoá hết → null', async () => {
    const env = await setup();
    const box = screen.getByRole('textbox', { name: /Thư mục sparse/ });
    expect(screen.queryByText(/extensions.worktreeConfig=true/)).toBeNull();
    await env.user.type(box, 'apps/web{enter}  packages/ui  {enter}');
    expect(screen.getByRole('note').textContent).toMatch(/extensions.worktreeConfig=true/);
    await env.user.click(screen.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(env.store.list()[0]?.settings.sparse).toEqual(['apps/web', 'packages/ui']));
    await env.user.clear(box);
    await env.user.click(screen.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(env.store.list()[0]?.settings.sparse).toBeNull());
    const updates = env.engine.calls.filter((c) => c.name === 'project.update').map((c) => c.input);
    expect(updates.at(-1)).toEqual({ projectId: FAKE_PROJECT_IDS.webShop, settings: { sparse: null } });
    expect(await screen.findByText('Đã lưu — áp dụng cho session mới.')).toBeTruthy();
  });

  it('F12 R25: chưa sửa sparse thì "Lưu", "Hoàn tác" tắt; "Hoàn tác" về danh sách đang lưu, không gọi engine', async () => {
    const env = await setup();
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Thư mục sparse' });
    const disabled = () => ['Lưu', 'Hoàn tác'].map((name) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled);
    expect(disabled()).toEqual([true, true]);
    await env.user.type(box, 'apps/web');
    expect(disabled()).toEqual([false, false]);
    await env.user.click(screen.getByRole('button', { name: 'Hoàn tác' }));
    expect([box.value, ...disabled()]).toEqual(['', true, true]);
    expect(env.engine.calls.some((c) => c.name === 'project.update')).toBe(false);
  });

  it('F12 R3d: engine cũ chưa có project.diskUsage → "chưa có"; chưa có event workspace_created → "chưa ghi nhận"', async () => {
    const env = await setup();
    for (const label of ['Dung lượng worktree của project', 'Dung lượng cache dùng chung']) {
      await waitFor(() => expect(screen.getByText(label).nextElementSibling?.textContent).toBe('chưa có'));
    }
    await waitFor(() => expect(screen.getByText('Worktree tạo gần nhất').nextElementSibling?.textContent).toBe('chưa ghi nhận lần tạo nào'));
    expect(env.engine.calls.filter((c) => c.name === 'audit.list').map((c) => c.input)).toEqual([
      { filter: { projectId: FAKE_PROJECT_IDS.webShop, types: ['workspace_created'] }, limit: 1 },
    ]);
  });

  it('F12 R3d: worktree tạo gần nhất = event workspace_created mới nhất của project: lúc tạo + thời gian tạo (durationMs)', async () => {
    const ts = Date.UTC(2026, 11, 20, 3, 15);
    await setup({ workspaceCreated: { projectId: FAKE_PROJECT_IDS.webShop, sessionId: SID, ts, payload: payload(3200) } });
    const at = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(ts);
    await waitFor(() => expect(lastCreated()).toBe(`${at} (tạo mất 3,2 giây)`));
  });

  it('F12 R3d: tạo dưới 1 giây hiện mili giây', async () => {
    await setup({ workspaceCreated: { projectId: FAKE_PROJECT_IDS.webShop, sessionId: SID, ts: ENDED, payload: payload(450) } });
    await waitFor(() => expect(lastCreated()).toMatch(/\(tạo mất 450 mili giây\)$/));
  });

  it('F12 R3d: event của project khác không tính → "chưa ghi nhận"', async () => {
    await setup({ workspaceCreated: { projectId: '01JF00000000000000000000ZZ', sessionId: SID, ts: ENDED, payload: payload(3200) } });
    await waitFor(() => expect(lastCreated()).toBe('chưa ghi nhận lần tạo nào'));
  });

  it('F12 R3d: payload thiếu durationMs → chỉ hiện lúc tạo, không bịa thời gian tạo', async () => {
    const bad = { ...payload(1), durationMs: undefined };
    await setup({ workspaceCreated: { projectId: FAKE_PROJECT_IDS.webShop, sessionId: SID, ts: ENDED, payload: bad } });
    const at = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(ENDED);
    await waitFor(() => expect(lastCreated()).toBe(at));
  });

  it('F12 R3d: audit.list lỗi → báo mã lỗi; engine chưa hỗ trợ (unsupported) → "chưa có"', async () => {
    await setup({ auditFail: 'internal' });
    await waitFor(() => expect(lastCreated()).toBe('không đọc được (mã internal)'));
    cleanup();
    await setup({ auditFail: 'unsupported' });
    await waitFor(() => expect(lastCreated()).toBe('chưa có'));
  });

  it('F12 R3d (JA): worktree tạo gần nhất hiện bằng tiếng Nhật', async () => {
    const ts = Date.UTC(2026, 11, 20, 3, 15);
    const store = createFakeProjects();
    const fake = createFakeCleanup({ workspaceCreated: { projectId: FAKE_PROJECT_IDS.webShop, sessionId: SID, ts, payload: payload(3200) } });
    const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: FAKE_PROJECT_IDS.webShop, tab: 'large-repo' } }, 'ja');
    await renderInShell({ ...store.handlers, ...settings.handlers, ...fake.handlers }, 'ja');
    const at = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }).format(ts);
    const dt = await screen.findByText('最後にワークツリーを作成した日時');
    await waitFor(() => expect(dt.nextElementSibling?.textContent).toBe(`${at}（作成に 3.2 秒）`));
  });

  it('T-10-44: thư mục tạo dở có nhãn riêng và lời giải thích; có file lạ → nói tên file, không báo "gỡ lỗi"', async () => {
    const env = await setup({
      worktrees: [
        { sessionId: '01JF0000000000000000000008', path: 'D:\\w\\s8', branch: 'aidev/dev/8-s8', endedAt: ENDED, unfinished: 'session_gone', foreign: { reason: 'file', path: 'ghi chú\u202e.md' }, sizeBytes: 10 },
        { sessionId: '01JF0000000000000000000009', path: 'D:\\w\\s9', branch: 'aidev/dev/9-s9', endedAt: ENDED, sizeBytes: 10 },
      ],
    });
    await env.user.click(screen.getByRole('button', { name: 'Dọn worktree…' }));
    const dlg = await screen.findByRole('group', { name: 'Gỡ 2 worktree?' });
    const rows = within(dlg).getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(rows[0]).toMatch(/^tạo dở.*bắt đầu tạo .*session không còn trong dữ liệu/);
    expect(rows[1]).not.toMatch(/tạo dở/);
    expect(within(dlg).getByText(/agent chưa chạy trong đó/)).toBeTruthy();
    await env.user.click(within(dlg).getByRole('button', { name: 'Gỡ worktree' }));
    const result = await screen.findByRole('status', { name: 'Kết quả dọn' });
    expect(within(result).getByText('không gỡ: có file không phải do lần tạo này: ghi chú⟨U+202E⟩.md')).toBeTruthy();
    expect(within(result).getByText('đã gỡ')).toBeTruthy();
  });

  it('F10 R9: "Dọn worktree" liệt kê (dryRun) → hộp xác nhận nói rõ file bị ignore cũng bị xoá → Gỡ (dryRun false)', async () => {
    const env = await setup({
      worktrees: [{ sessionId: '01JF0000000000000000000009', path: 'D:\\aidev\\worktrees\\s9', branch: 'aidev/dev/9-s9', endedAt: ENDED, sizeBytes: 3 * 1024 * 1024 }],
    });
    await env.user.click(screen.getByRole('button', { name: 'Dọn worktree…' }));
    const dlg = await screen.findByRole('group', { name: 'Gỡ 1 worktree?' });
    expect(within(dlg).getByText(/file bị .gitignore \(build, cache\)/)).toBeTruthy();
    expect(within(dlg).getByText('D:\\aidev\\worktrees\\s9')).toBeTruthy();
    expect(env.engine.calls.filter((c) => c.name === 'project.cleanupWorktrees').map((c) => c.input)).toEqual([
      { projectId: FAKE_PROJECT_IDS.webShop, olderThanDays: CLEANUP_DEFAULT_DAYS, dryRun: true },
    ]);
    await env.user.click(within(dlg).getByRole('button', { name: 'Gỡ worktree' }));
    const result = await screen.findByRole('status', { name: 'Kết quả dọn' });
    expect(within(result).getByText(/đã gỡ/)).toBeTruthy();
    expect(env.engine.calls.filter((c) => c.name === 'project.cleanupWorktrees').at(-1)?.input).toEqual({
      projectId: FAKE_PROJECT_IDS.webShop, olderThanDays: CLEANUP_DEFAULT_DAYS, dryRun: false,
      expected: [{ sessionId: '01JF0000000000000000000009', path: 'D:\\aidev\\worktrees\\s9', branch: 'aidev/dev/9-s9', endedAt: ENDED }],
    });
  });

  it('T-10-44: mục đổi sau khi đã hiện → không gỡ, nói rõ để xem lại', async () => {
    const env = await setup({ worktrees: [{ sessionId: '01JF0000000000000000000009', path: 'D:\\w\\s9', branch: 'aidev/dev/9-s9', endedAt: ENDED, sizeBytes: null }] });
    await env.user.click(screen.getByRole('button', { name: 'Dọn worktree…' }));
    const dlg = await screen.findByRole('group', { name: 'Gỡ 1 worktree?' });
    env.fake.touchWorktree('01JF0000000000000000000009', ENDED + 1);
    await env.user.click(within(dlg).getByRole('button', { name: 'Gỡ worktree' }));
    expect(within(await screen.findByRole('status', { name: 'Kết quả dọn' })).getByText(/không gỡ: mục này đã đổi từ lúc bạn xem danh sách/)).toBeTruthy();
  });

  it('F10 R9: Huỷ ở hộp xác nhận → không gọi dryRun false', async () => {
    const env = await setup({ worktrees: [{ sessionId: '01JF0000000000000000000009', path: 'D:\\w\\s9', branch: 'aidev/dev/9-s9', endedAt: ENDED, sizeBytes: null }] });
    await env.user.click(screen.getByRole('button', { name: 'Dọn worktree…' }));
    const dlg = await screen.findByRole('group', { name: 'Gỡ 1 worktree?' });
    await env.user.click(within(dlg).getByRole('button', { name: 'Huỷ' }));
    expect(screen.queryByRole('group', { name: 'Gỡ 1 worktree?' })).toBeNull();
    expect(env.engine.calls.filter((c) => c.name === 'project.cleanupWorktrees').every((c) => (c.input as { dryRun: boolean }).dryRun)).toBe(true);
  });

  it('AC-10-19 (UI): chỉ tải branch khi mở; xoá gửi expectedShas = sha đã hiện; lỗi từng branch hiện riêng', async () => {
    const env = await setup({
      branches: [branch('1-s1', SHA.a), branch('2-s2', SHA.b, 'closed'), branch('3-s3', SHA.c, 'none')],
      failWith: { 'aidev/dev/3-s3': 'too_recent' },
    });
    expect(env.engine.calls.some((c) => c.name === 'project.remoteBranches')).toBe(false);
    await env.user.click(screen.getByRole('button', { name: 'Dọn branch trên remote…' }));
    await env.user.click(await screen.findByRole('checkbox', { name: /aidev\/dev\/1-s1/ }));
    await env.user.click(screen.getByRole('checkbox', { name: /aidev\/dev\/2-s2/ }));
    await env.user.click(screen.getByRole('checkbox', { name: /aidev\/dev\/3-s3/ }));
    // Branch s2 tiến trên remote sau khi đã hiện cho dev → engine trả branch_moved.
    env.fake.moveBranch('aidev/dev/2-s2', 'd'.repeat(40));
    await env.user.click(screen.getByRole('button', { name: 'Xoá 3 branch đã chọn…' }));
    const dlg = screen.getByRole('group', { name: 'Xoá 3 branch trên remote? Không hoàn tác được.' });
    expect(env.engine.calls.some((c) => c.name === 'project.deleteRemoteBranches')).toBe(false);
    await env.user.click(within(dlg).getByRole('button', { name: 'Xoá trên remote' }));
    const result = await screen.findByRole('status', { name: 'Kết quả dọn' });
    expect(env.engine.calls.find((c) => c.name === 'project.deleteRemoteBranches')?.input).toEqual({
      projectId: FAKE_PROJECT_IDS.webShop,
      branches: ['aidev/dev/1-s1', 'aidev/dev/2-s2', 'aidev/dev/3-s3'],
      expectedShas: { 'aidev/dev/1-s1': SHA.a, 'aidev/dev/2-s2': SHA.b, 'aidev/dev/3-s3': SHA.c },
      olderThanDays: CLEANUP_DEFAULT_DAYS,
    });
    expect(within(result).getByText('aidev/dev/1-s1: đã xoá')).toBeTruthy();
    expect(within(result).getByText('aidev/dev/2-s2: không xoá — branch đã có commit mới sau khi liệt kê')).toBeTruthy();
    expect(within(result).getByText('aidev/dev/3-s3: không xoá — session kết thúc chưa đủ số ngày')).toBeTruthy();
  });

  it('AC-10-71, F10 R9: origin khác địa chỉ project đã ghi nhận → không xoá gì, nói lý do và cách đi tiếp', async () => {
    const env = await setup({ branches: [branch('1-s1', SHA.a)] }, { 'project.deleteRemoteBranches': () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'remote_changed' })); } });
    await env.user.click(screen.getByRole('button', { name: 'Dọn branch trên remote…' }));
    await env.user.click(await screen.findByRole('checkbox', { name: /aidev\/dev\/1-s1/ }));
    await env.user.click(screen.getByRole('button', { name: 'Xoá 1 branch đã chọn…' }));
    const health = () => env.engine.calls.filter((c) => c.name === 'projects.health').length;
    const before = health();
    await env.user.click(within(screen.getByRole('group', { name: /Xoá 1 branch trên remote/ })).getByRole('button', { name: 'Xoá trên remote' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Chưa xoá branch nào: địa chỉ origin của repo khác.*xác nhận địa chỉ mới ở tab Tổng quan/);
    await waitFor(() => expect(health()).toBeGreaterThan(before)); // đọc lại địa chỉ để tab Tổng quan hiện ô xác nhận ngay
  });

  it('F10 R9: chọn quá giới hạn (200 branch) → báo giới hạn, nút xoá khoá; bỏ bớt một → xoá được', async () => {
    expect(CLEANUP_LIMITS.maxDeleteBranches).toBe(200);
    // Hạ giới hạn còn 3 trong test: bấm 201 ô mất hơn một giây (mỗi lần bấm vẽ lại cả danh sách), máy chậm thì quá giờ.
    const max = vi.spyOn(CLEANUP_LIMITS, 'maxDeleteBranches', 'get').mockReturnValue(3 as never);
    onTestFinished(() => max.mockRestore());
    const n = 4;
    const env = await setup({ branches: Array.from({ length: n }, (_, i) => branch(`${i + 1}-s`, SHA.a)) });
    await env.user.click(screen.getByRole('button', { name: 'Dọn branch trên remote…' }));
    await screen.findByText('aidev/dev/1-s', { exact: false });
    const boxes = [...document.querySelectorAll<HTMLInputElement>('.pj-check input')];
    expect(boxes).toHaveLength(n);
    for (const b of boxes) fireEvent.click(b);
    expect(screen.getByText('Chọn tối đa 3 branch mỗi lần xoá.')).toBeTruthy();
    expect(screen.getByText<HTMLButtonElement>(`Xoá ${n} branch đã chọn…`).disabled).toBe(true);
    fireEvent.click(boxes[0] as HTMLInputElement);
    expect(screen.queryByText('Chọn tối đa 3 branch mỗi lần xoá.')).toBeNull();
    expect(screen.getByText<HTMLButtonElement>(`Xoá ${n - 1} branch đã chọn…`).disabled).toBe(false);
  });

  it('F10 R9: đổi số ngày → remoteBranches gửi olderThanDays mới', async () => {
    const env = await setup({ branches: [branch('1-s1', SHA.a)] });
    const days = screen.getByRole('spinbutton', { name: 'Session đã kết thúc quá (ngày)' });
    await env.user.clear(days);
    await env.user.type(days, '7');
    await env.user.click(screen.getByRole('button', { name: 'Dọn branch trên remote…' }));
    await screen.findByRole('checkbox', { name: /aidev\/dev\/1-s1/ });
    expect(env.engine.calls.filter((c) => c.name === 'project.remoteBranches').at(-1)?.input).toEqual({ projectId: FAKE_PROJECT_IDS.webShop, olderThanDays: 7 });
  });
});
