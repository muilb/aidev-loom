// @vitest-environment jsdom
// T-12-09: Settings › Bảo mật (Phase 1) trên engine giả, gắn trong khung thật (danh mục = `useScreenLocation`).
import { ApiFailure, BUILTIN_SENSITIVE_PATTERNS, DEFAULT_POLICY, apiError } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

type Category = 'general' | 'agent' | 'jev' | 'limits' | 'security';

function setup(category: Category = 'security') {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category } });
  return renderInShell({ ...settings.handlers, ...createFakeAgents().handlers });
}

describe('Settings › Bảo mật (T-12-09)', () => {
  it('F12 R10: hiện mức cô lập đang dùng (Mức A) + ngăn được / không ngăn được / quy tắc; không có lựa chọn mức khác', async () => {
    const env = await setup();
    expect(await screen.findByText('Mức A — Hậu kiểm: agent có quyền như tài khoản Windows của bạn')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ngăn được' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Không ngăn được' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Quy tắc sử dụng' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Mức cô lập agent' })).queryAllByRole('radio')).toHaveLength(0);
    expect(env.engine.calls.some((c) => c.name === 'isolation.status')).toBe(true);
  });

  it('F12 R12b (điều hướng), F16 R2: danh mục trong sidebar của màn; mở thẳng Bảo mật; NFR-10 đổi JA ngay', async () => {
    const env = await setup();
    expect(await screen.findByRole('heading', { name: 'Bảo mật' })).toBeTruthy();
    const categories = within(screen.getByRole('complementary')).getByRole('region', { name: 'Danh mục cài đặt' });
    expect(within(categories).getByRole('button', { name: 'Bảo mật' }).getAttribute('aria-current')).toBe('page');
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('heading', { name: 'セキュリティ' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: '防げること' })).toBeTruthy();
  });
});

describe('Settings › Bảo mật Phase 2 (T-12-37)', () => {
  async function open(readScope: 'worktree' | 'unrestricted' = 'worktree', over: FakeHandlers = {}) {
    const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'security' } });
    if (readScope !== 'worktree') settings.handlers['settings.update']({ security: { readScope } });
    const env = await renderInShell({ ...settings.handlers, ...createFakeAgents().handlers, ...over });
    const group = await screen.findByRole('group', { name: 'Phạm vi đọc của agent' });
    const radio = (name: string) => within(group).getByRole<HTMLInputElement>('radio', { name });
    const updates = () => env.engine.calls.filter((c) => c.name === 'settings.update' && JSON.stringify(c.input).includes('readScope')).map((c) => c.input);
    return { settings, user: userEvent.setup(), group, updates, worktree: () => radio('Chỉ trong worktree (mặc định)'), unrestricted: () => radio('Không giới hạn') };
  }

  it('AC-12-11 (UI): chọn "Không giới hạn" → hộp xác nhận nêu hậu quả, chưa lưu; Enter / Esc / "Giữ giới hạn" không đổi gì', async () => {
    const env = await open();
    expect(env.worktree().checked).toBe(true);
    for (const leave of ['{Enter}', '{Escape}', 'click']) {
      await env.user.click(env.unrestricted());
      const dlg = await screen.findByRole('alertdialog', { name: 'Bỏ giới hạn phạm vi đọc?' });
      expect(within(dlg).getAllByRole('listitem')).toHaveLength(4);
      expect(dlg.textContent).toContain('Agent đọc được file ngoài project');
      expect(document.activeElement?.textContent).toBe('Giữ giới hạn');
      if (leave === 'click') await env.user.click(within(dlg).getByRole('button', { name: 'Giữ giới hạn' }));
      else await env.user.keyboard(leave);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(env.updates()).toEqual([]);
      expect([env.worktree().checked, env.unrestricted().checked]).toEqual([true, false]);
    }
  });

  it('AC-12-11 (UI): "Bỏ giới hạn" → lưu đúng một khoá, hiện cảnh báo; về worktree đổi ngay, không hỏi', async () => {
    const env = await open();
    await env.user.click(env.unrestricted());
    await env.user.click(await screen.findByRole('button', { name: 'Bỏ giới hạn' }));
    await waitFor(() => expect(env.unrestricted().checked).toBe(true));
    expect(env.updates()).toEqual([{ security: { readScope: 'unrestricted' } }]);
    expect(env.settings.current().security).toEqual({ readScope: 'unrestricted', guards: [] });
    expect(within(env.group).getByRole('note').textContent).toContain('đang không giới hạn');
    await env.user.click(env.worktree());
    await waitFor(() => expect(env.worktree().checked).toBe(true));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(env.group).queryByRole('note')).toBeNull();
    expect(env.settings.current().security.readScope).toBe('worktree');
  });

  it('F12 R15: đang unrestricted → cảnh báo hiện ngay khi mở; lưu lỗi → báo, ô chọn giữ giá trị engine đang dùng', async () => {
    const env = await open('unrestricted', {
      'settings.update': (p) => {
        if (p.security) throw new ApiFailure(apiError('internal', 'x'));
        return seededSettings({}).current();
      },
    });
    expect(within(env.group).getByRole('note')).toBeTruthy();
    await env.user.click(env.worktree());
    expect((await within(env.group).findByRole('alert')).textContent).toContain('internal');
    expect(env.unrestricted().checked).toBe(true);
  });

  it('F12 R11, R15: danh sách nhạy cảm và đường dẫn bảo vệ hiện đủ, chỉ xem', async () => {
    await open();
    for (const [name, want] of [['Danh sách nhạy cảm (luôn chặn)', BUILTIN_SENSITIVE_PATTERNS], ['Đường dẫn bảo vệ mặc định', DEFAULT_POLICY.protected_paths]] as const) {
      const region = screen.getByRole('region', { name });
      expect(within(region).getAllByRole('listitem').map((l) => l.textContent)).toEqual([...want]);
      expect(region.querySelectorAll('button, input, textarea, select')).toHaveLength(0);
    }
  });

  it('T-08-21, F12 R10: engine dừng tiến trình bằng cách dự phòng → cảnh báo kèm cách xử lý; bình thường thì không có', async () => {
    const status = { level: 'A' as const, supported: ['A' as const], sensitive: [], protectedPaths: [] };
    await open('worktree', { 'isolation.status': () => ({ ...status, treeKill: 'taskkill' }) });
    const note = within(screen.getByRole('region', { name: 'Mức cô lập agent' })).getByRole('note');
    expect(note.textContent).toContain('có thể sót tiến trình con');
    expect(note.textContent).toContain('Cách xử lý');
    cleanup();
    await open('worktree', { 'isolation.status': () => ({ ...status, treeKill: 'job-object' }) });
    expect(within(screen.getByRole('region', { name: 'Mức cô lập agent' })).queryByRole('note')).toBeNull();
  });

  it('F12 R11, R15: engine trả danh sách rỗng → nói rõ chưa có; isolation.status lỗi → vẫn đổi được phạm vi đọc', async () => {
    await open('worktree', { 'isolation.status': () => ({ level: 'A', supported: ['A'], sensitive: [], protectedPaths: [] }) });
    expect(screen.getAllByText('Engine chưa trả danh sách này nên app không hiện được.')).toHaveLength(2);
    cleanup();
    const env = await open('worktree', {
      'isolation.status': () => {
        throw new ApiFailure(apiError('internal', 'x'));
      },
    });
    expect(env.worktree().disabled).toBe(false);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
  });
});
