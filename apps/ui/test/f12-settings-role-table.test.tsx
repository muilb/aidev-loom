// @vitest-environment jsdom
// T-12-54: bảng "Agent theo vai trò" và khung sửa bên phải ở Settings › Agent (Owner chốt 2026-12-28, issue #690), trong khung thật
// với engine giả. Nội dung của khung sửa: `f12-settings-agent*.test.tsx`, `f12-settings-custom-roles.test.tsx`.
import type { AgentResolution, RoleDefinition } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeRoles } from '../src/screens/projects/fake-roles.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents, fakeProvider, fakeResolution } from '../src/screens/settings/fake-agents.ts';
import { openRole, renderInShell, roleRow, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const IMPL = 'Implementer (viết code)';
const REV = 'Reviewer (review)';
const TESTER: RoleDefinition = { id: 'tester', base: 'implementer', label: 'Tester', onUnavailable: 'next' };

async function open(resolutions?: AgentResolution[], codex: 'ok' | 'missing' = 'ok') {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'agent' } });
  settings.setCustomRoles([TESTER]);
  const projects = createFakeProjects();
  await renderInShell({
    ...settings.handlers,
    ...projects.handlers,
    ...createFakeAgents({ providers: [fakeProvider('claude'), fakeProvider('codex', { auth: { state: codex } }, false)], ...(resolutions ? { resolutions } : {}) }).handlers,
    ...createFakeRoles({ settings: settings.current, setCustomRoles: settings.setCustomRoles, projects: projects.list }).handlers,
  });
  const user = userEvent.setup();
  const press = (box: HTMLElement, name: string) => user.click(within(box).getByRole('button', { name }));
  await screen.findByRole('button', { name: 'Sửa Tester (tester)' }, { timeout: 5000 });
  return { settings, user, press };
}
const cells = async (name: string) => [...(await roleRow(name)).children].map((c) => c.textContent);
const panel = () => document.querySelector('.st-panel');

describe('Settings › Agent: bảng vai trò (T-12-54)', () => {
  it('F12 R6, R6b, R6c: mỗi vai trò một hàng; "đang dùng" đúng mục mà agents.resolve chọn, mục khác hiện trạng thái', async () => {
    const skipped: AgentResolution['skipped'] = [{ ref: { provider: 'codex', model: 'gpt-5' }, reason: 'not_logged_in' }, { ref: { provider: 'claude', model: 'claude-opus-5-5' }, reason: 'diversity' }];
    await open([fakeResolution('implementer'), fakeResolution('reviewer', { skipped, selected: { provider: 'claude', model: 'claude-sonnet-5-5' } }), fakeResolution('planner', { selected: null })]);
    const names = [...document.querySelectorAll('.st-roles tbody strong')].map((e) => e.textContent);
    expect(names).toEqual(['Implementer', 'Tester', 'Reviewer', 'Planner', 'Assistant']);
    const chain = async (name: string) => within(within(await roleRow(name)).getByRole('list')).getAllByRole('listitem').map((li) => li.textContent);
    await waitFor(async () => expect(await chain(IMPL)).toEqual(['claude / opus Đang dùng', 'claude / sonnet Dùng được']));
    expect((await chain(REV))[2]).toBe('claude / sonnet Đang dùng');
    expect((await chain(REV)).filter((x) => x?.includes('Đang dùng'))).toHaveLength(1);
    // Không mục nào được chọn, hoặc engine không trả vai trò đó → không dòng nào "đang dùng".
    for (const name of ['Planner (lập kế hoạch)', 'Assistant (chat)']) expect((await chain(name)).join()).not.toContain('Đang dùng');
    expect((await cells(IMPL)).slice(2)).toEqual(['Dừng bước', 'Mặc định', 'Sửa']);
    expect((await cells('Tester (tester)')).slice(1)).toEqual(['Dùng chuỗi của Implementer', 'Thử mục kế tiếp', 'Theo vai trò gốc', 'Sửa']);
    expect((await cells('Assistant (chat)'))[2]).toBe('—');
  });

  it('F12 R6: mục engine chọn mà provider vừa đăng xuất → hiện "Chưa đăng nhập", không hiện "Đang dùng"', async () => {
    await open([fakeResolution('reviewer', { selected: { provider: 'codex', model: 'gpt-5' } })], 'missing');
    const row = await roleRow(REV);
    expect(within(row).getAllByRole('listitem')[0]?.textContent).toBe('codex / default Chưa đăng nhập');
    expect(within(row).queryByText('Đang dùng')).toBeNull();
  });

  it('issue #690 điểm 13, NFR-09: chưa bấm "Sửa" thì không có khung sửa; bấm thì khung hiện và focus ô đầu; "Đóng" thì ẩn, focus về nút vừa bấm', async () => {
    const { user, press } = await open();
    expect(panel()).toBeNull();
    expect(document.querySelector('.st-agent')?.hasAttribute('data-editing')).toBe(false);
    const button = within(await roleRow(REV)).getByRole('button');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await user.click(button);
    const box = screen.getByRole('group', { name: REV });
    // Khung nằm ngay sau thẻ của bảng, nên màn hẹp thấy nó ngay dưới bảng.
    expect(box.previousElementSibling?.contains(button)).toBe(true);
    expect(document.activeElement).toBe(within(box).getByRole('combobox', { name: 'Khác biệt với implementer' }));
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect((await roleRow(REV)).hasAttribute('data-editing')).toBe(true);
    expect(document.querySelector('.st-agent')?.hasAttribute('data-editing')).toBe(true);
    await press(box, 'Đóng');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(button);
    // Vai trò không có ô nào (assistant đang dùng mặc định) → focus chính khung.
    await user.click(within(await roleRow('Assistant (chat)')).getByRole('button'));
    expect(document.activeElement).toBe(panel());
  });

  it('F12 R25, issue #690 điểm 13: đóng khung khi còn bản nháp → bản nháp còn nguyên, chỉ hàng đó có dấu "chưa lưu"; hoàn tác thì hết', async () => {
    const { press } = await open();
    await press(await openRole(IMPL), 'Thêm dòng');
    await press(await openRole(IMPL), 'Đóng');
    expect(within(await roleRow(IMPL)).getByText('chưa lưu')).toBeTruthy();
    expect(within(await roleRow('Tester (tester)')).queryByText('chưa lưu')).toBeNull();
    // Bảng vẫn hiện giá trị đã lưu.
    expect((await cells(IMPL))[3]).toBe('Mặc định');
    const box = await openRole(IMPL);
    expect(within(box).getByRole('combobox', { name: 'Model dòng 1' })).toBeTruthy();
    expect(within(box).getByText('1 thay đổi chưa lưu')).toBeTruthy();
    // Model để trống thì chưa lưu được, vẫn hoàn tác được.
    fireEvent.change(within(box).getByRole('combobox', { name: 'Model dòng 1' }), { target: { value: ' ' } });
    expect(within(box).getByRole<HTMLButtonElement>('button', { name: 'Lưu' }).disabled).toBe(true);
    await press(box, 'Hoàn tác');
    expect(within(await roleRow(IMPL)).queryByText('chưa lưu')).toBeNull();
    expect(within(box).getByText('Chưa có thay đổi')).toBeTruthy();
  });

  it('kết quả lưu hiện ở khung đang sửa; mở vai trò khác hoặc sửa tiếp thì mất', async () => {
    const { press } = await open();
    const box = await openRole(IMPL);
    await press(box, 'Thêm dòng');
    await press(box, 'Lưu');
    expect(await within(box).findByText('Đã lưu — áp dụng cho session mới.')).toBeTruthy();
    await waitFor(async () => expect((await cells(IMPL))[3]).toBe('Đã sửa'));
    await press(box, 'Thêm dòng');
    expect(within(box).queryByText(/Đã lưu/)).toBeNull();
    await press(box, 'Lưu');
    await within(box).findByText(/Đã lưu/);
    expect(within(await openRole(REV)).queryByText(/Đã lưu/)).toBeNull();
  });

  it('F12 R6c, NFR-09: xoá vai trò tuỳ chỉnh đang sửa → khung đóng, focus về tiêu đề của bảng', async () => {
    const { user, press } = await open();
    await press(await openRole('Tester (tester)'), 'Xoá vai trò');
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Xoá vai trò' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sửa Tester (tester)' })).toBeNull());
    expect(panel()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Agent theo vai trò' })));
  });
});
