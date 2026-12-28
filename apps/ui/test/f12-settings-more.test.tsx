// @vitest-environment jsdom
// T-12-55: phần dài của Settings › Bảo mật và Jev mặc định thu gọn (F12 R10, R11, R15, R17, R18; Owner chốt 2026-12-28, issue #690
// điểm 22), trong khung thật với engine giả. Nội dung bên trong: test riêng của từng nhóm.
import type { ApiOutput } from '@aidev/contracts';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { createFakeGuards } from '../src/screens/settings/fake-guards.ts';
import { createFakeJev } from '../src/screens/settings/fake-jev.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

async function open(category: 'security' | 'jev', isolation: Partial<ApiOutput<'isolation.status'>> = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category } });
  const agents = createFakeAgents({ providers: [fakeProvider('claude')] }).handlers;
  await renderInShell({
    ...settings.handlers,
    ...createFakeProjects().handlers,
    ...agents,
    ...createFakeJev(settings.current).handlers,
    ...createFakeGuards(() => settings.current().security.guards).handlers,
    'isolation.status': (input) => ({ ...agents['isolation.status'](input), ...isolation }),
  });
  await screen.findByRole('heading', { level: 1, name: category === 'jev' ? 'Jev' : 'Bảo mật' });
  return userEvent.setup();
}
const card = (name: string) => screen.findByRole('region', { name }, { timeout: 5000 });
const more = (box: HTMLElement) => box.querySelector(':scope > details') as HTMLDetailsElement;
/** Dòng tóm tắt, không gồm tiêu đề. */
const summary = (d: HTMLElement) => d.querySelector(':scope > summary > :last-child')?.textContent;

describe('Settings: phần dài mặc định thu gọn (T-12-55)', () => {
  it.each([
    ['security', 'Mức cô lập agent', /^Mức A/],
    ['security', 'Danh sách nhạy cảm (luôn chặn)', /^Chỉ xem\. .*có ngoại lệ, mở để xem\.$/],
    ['security', 'Đường dẫn bảo vệ mặc định', /^Chỉ xem\. Project thêm được/],
    ['security', 'Thử guard', /^Thử một lần gọi tool/],
    ['jev', 'Thử câu hỏi', /Tốn lượt gọi và token/],
    ['jev', 'Điểm quyết định built-in', /^Những chỗ aidev tự hỏi Jev/],
  ] as const)('F12 R10, R11, R15, R17, R18: %s › %s đóng sẵn, có tiêu đề và một dòng tóm tắt; bấm thì mở', async (category, name, line) => {
    const user = await open(category);
    const box = await card(name);
    expect(more(box).open).toBe(false);
    const head = more(box).querySelector('summary') as HTMLElement;
    expect(within(head).getByRole('heading', { name })).toBeTruthy();
    expect(summary(more(box))).toMatch(line);
    await user.click(head);
    expect(more(box).open).toBe(true);
  });

  it('F12 R10: cảnh báo dừng tiến trình bằng cách dự phòng nằm ngoài phần thu gọn', async () => {
    await open('security', { treeKill: 'taskkill' });
    const note = within(await card('Mức cô lập agent')).getByRole('note');
    expect(note.closest('details')).toBeNull();
  });

  it('F12 R11, R15: engine trả danh sách rỗng → cảnh báo nằm ngoài phần thu gọn; danh sách còn lại không có cảnh báo', async () => {
    await open('security', { sensitive: [] });
    const warning = (await card('Danh sách nhạy cảm (luôn chặn)')).querySelector('.st-warn');
    expect(warning).toBeTruthy();
    expect(warning?.closest('details')).toBeNull();
    expect((await card('Danh sách nhạy cảm (luôn chặn)')).querySelector('ul')).toBeNull();
    expect((await card('Đường dẫn bảo vệ mặc định')).querySelector('.st-warn')).toBeNull();
  });

  it('F12 R18: các ô ít dùng của Jev đóng sẵn, tóm tắt theo giá trị đang gõ; có ô sai thì nói ngay ở dòng tóm tắt', async () => {
    await open('jev');
    const timeout = await screen.findByLabelText<HTMLInputElement>('Thời gian chờ (giây)');
    const rare = timeout.closest('details') as HTMLDetailsElement;
    expect(rare.open).toBe(false);
    for (const label of ['Model ghim', 'Số lần gọi tối đa mỗi session']) expect(screen.getByLabelText(label).closest('details')).toBe(rare);
    expect(screen.getByLabelText('Tên biến môi trường chứa khoá').closest('details')).toBeNull();
    fireEvent.change(timeout, { target: { value: '7' } });
    expect(summary(rare)).toMatch(/· chờ 7 giây ·/);
    fireEvent.change(timeout, { target: { value: '0' } });
    expect(summary(rare)).toBe('Có ô chưa đúng. Mở phần này để sửa.');
    // Ô ngoài phần thu gọn sai thì dòng tóm tắt không báo nhầm.
    fireEvent.change(timeout, { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Tên biến môi trường chứa khoá'), { target: { value: 'a b' } });
    expect(summary(rare)).toMatch(/· chờ 7 giây ·/);
  });
});
