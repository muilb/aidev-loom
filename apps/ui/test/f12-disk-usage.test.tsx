// @vitest-environment jsdom
// T-12-32: dung lượng worktree / cache dùng chung ở tab Repo lớn (F12 R3d) qua `project.diskUsage` trên engine giả.
import type { ApiErrorCode, ApiOutput } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeCleanup } from '../src/screens/projects/fake-cleanup.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

type Usage = ApiOutput<'project.diskUsage'>;
const AT = Date.UTC(2026, 11, 25, 8, 30);
const MEASURING: Usage = { state: 'measuring', measuredAt: null, worktrees: null, cache: null };
const READY: Usage = {
  state: 'ready',
  measuredAt: AT,
  worktrees: { bytes: 3 * 1024, files: 40, complete: true, count: 2 },
  cache: { bytes: 500, files: 1, complete: true },
};
const fmt = (lng: string, unit: 'byte' | 'kilobyte', v: number) =>
  new Intl.NumberFormat(lng, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 1 }).format(v);
const cell = (label: string) => screen.getByText(label).nextElementSibling;
const WT = 'Dung lượng worktree của project';
const CACHE = 'Dung lượng cache dùng chung';
const usageCalls = (engine: { calls: readonly { name: string; input: unknown }[] }) => engine.calls.filter((c) => c.name === 'project.diskUsage');

async function setup(diskUsage: Array<Usage | ApiErrorCode>, lng: 'vi' | 'ja' = 'vi') {
  const store = createFakeProjects();
  const fake = createFakeCleanup({ diskUsage });
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: FAKE_PROJECT_IDS.webShop, tab: 'large-repo' } }, lng);
  const { engine } = await renderInShell({ ...store.handlers, ...settings.handlers, ...fake.handlers }, lng);
  return { engine, user: userEvent.setup() };
}

describe('Tab Repo lớn: dung lượng (T-12-32, F12 R3d)', () => {
  it('mở tab không chờ đo: tab hiện ngay với "đang đo…", engine còn `measuring` thì hỏi lại, xong thì hiện số', async () => {
    const env = await setup([MEASURING, MEASURING, READY]);
    await screen.findByRole('tab', { name: 'Repo lớn', selected: true });
    expect(screen.getByRole('textbox', { name: /Thư mục sparse/ })).toBeTruthy();
    await waitFor(() => expect(cell(WT)?.textContent).toBe('đang đo…'));
    expect(cell(WT)?.getAttribute('aria-busy')).toBe('true');
    await waitFor(() => expect(cell(WT)?.textContent).toBe(`${fmt('vi-VN', 'kilobyte', 3)} · 2 worktree`), { timeout: 5000 });
    expect(cell(CACHE)?.textContent).toBe(fmt('vi-VN', 'byte', 500));
    expect(cell('Đo lúc')?.textContent).toContain(new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(AT));
    expect(usageCalls(env.engine).map((c) => c.input)).toEqual([0, 1, 2].map(() => ({ projectId: FAKE_PROJECT_IDS.webShop })));
  });

  it('`ready` thì không hỏi lại; rời tab khi đang đo thì thôi hỏi', async () => {
    const env = await setup([MEASURING]);
    await waitFor(() => expect(usageCalls(env.engine).length).toBeGreaterThanOrEqual(1));
    await env.user.click(screen.getByRole('tab', { name: 'Tổng quan' }));
    const n = usageCalls(env.engine).length;
    await new Promise((r) => setTimeout(r, 1500));
    expect(usageCalls(env.engine).length).toBe(n);
    cleanup();
    const env2 = await setup([READY]);
    await waitFor(() => expect(cell(CACHE)?.textContent).toBe(fmt('vi-VN', 'byte', 500)));
    await new Promise((r) => setTimeout(r, 1300));
    expect(usageCalls(env2.engine)).toHaveLength(1);
  });

  it('dừng ở trần đo → "ít nhất"; đang đo lại kèm số cũ; lần đo lỗi; "Đo lại" gửi refresh', async () => {
    const partial: Usage = { ...READY, state: 'measuring', cache: { bytes: 500, files: 1, complete: false } };
    const env = await setup([partial, { ...partial, state: 'failed' }]);
    await waitFor(() => expect(cell(CACHE)?.textContent).toBe(`ít nhất ${fmt('vi-VN', 'byte', 500)} (dừng ở trần đo) (đang đo lại…)`));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Đo lại' }).disabled).toBe(true);
    await waitFor(() => expect(cell(WT)?.textContent).toMatch(/· 2 worktree không đo được$/), { timeout: 3000 });
    await env.user.click(screen.getByRole('button', { name: 'Đo lại' }));
    await waitFor(() => expect(usageCalls(env.engine).at(-1)?.input).toEqual({ projectId: FAKE_PROJECT_IDS.webShop, refresh: true }));
  });

  it('lần đo đầu lỗi (chưa có số) → "không đo được"; query lỗi → mã lỗi', async () => {
    await setup([{ ...MEASURING, state: 'failed' }]);
    await waitFor(() => expect(cell(WT)?.textContent).toBe('không đo được'));
    expect(screen.queryByRole('button', { name: 'Đo lại' })).toBeNull();
    cleanup();
    await setup(['internal']);
    await waitFor(() => expect(cell(CACHE)?.textContent).toBe('không đọc được (mã internal)'));
  });

  it('"Đo lại" lỗi → hiện mã lỗi, số cũ giữ nguyên', async () => {
    const env = await setup([READY, 'internal']);
    await env.user.click(await screen.findByRole('button', { name: 'Đo lại' }));
    expect((await screen.findByRole('alert')).textContent).toBe(' không đo lại được (mã internal)');
    expect(cell(CACHE)?.textContent).toBe(fmt('vi-VN', 'byte', 500));
  });

  it('JA: số và nhãn tiếng Nhật', async () => {
    await setup([{ ...READY, worktrees: { bytes: 3 * 1024, files: 40, complete: false, count: 2 } }], 'ja');
    const dt = await screen.findByText('プロジェクトのワークツリーの容量');
    await waitFor(() => expect(dt.nextElementSibling?.textContent).toBe(`${fmt('ja-JP', 'kilobyte', 3)} 以上（計測の上限で停止） · ワークツリー 2 件`));
    expect(screen.getByRole('button', { name: '再計測' })).toBeTruthy();
  });
});
