// @vitest-environment jsdom
// F10 R5: địa chỉ `origin` khác địa chỉ project đã ghi nhận → tab Tổng quan hiện cả hai và hỏi xác nhận một lần; cũng dùng khi repo chuyển địa chỉ.
import { ApiFailure, apiError, type Project } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../src/screens/projects/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
const { webShop: WEB } = FAKE_PROJECT_IDS;
const ASK: NonNullable<Project['originToConfirm']> = {
  kept: { fetch: ['https://github.com/team/web-shop.git'], push: ['https://github.com/team/web-shop.git'] },
  now: { fetch: ['https://github.com/team/web-shop.git'], push: ['https://github.com/me/web-shop.git'] },
};

async function setup(lng: 'vi' | 'ja' = 'vi', over: FakeHandlers = {}) {
  const store = createFakeProjects(defaultFakeProjects().map((p) => (p.id === WEB ? { ...p, originToConfirm: ASK } : p)));
  /** Như engine đọc lại `origin`: đổi địa chỉ cần hỏi, hay tắt ô khi origin đã về địa chỉ cũ. */
  const origin = (ask: Project['originToConfirm']) => Object.assign(store.list().find((p) => p.id === WEB) ?? {}, { originToConfirm: ask });
  const { engine } = await renderInShell({ ...store.handlers, ...seededSettings({ lastScreen: 'projects', projects: { projectId: WEB, tab: 'overview' } }, lng).handlers, ...over }, lng);
  await screen.findByRole('textbox', { name: lng === 'vi' ? 'Tên hiển thị' : '表示名' });
  const name = lng === 'vi' ? 'Địa chỉ origin của repo khác địa chỉ project đã ghi nhận' : 'リポジトリの origin のアドレスが、プロジェクトに記録したアドレスと異なります';
  const sent = () => engine.calls.filter((c) => c.name === 'project.confirmOrigin').map((c) => c.input);
  return { sent, origin, notice: () => screen.queryByRole('region', { name }), user: userEvent.setup() };
}

describe('xác nhận địa chỉ origin mới (F10 R5)', () => {
  it('AC-10-71: hiện địa chỉ đã ghi nhận và địa chỉ lúc này, lý do, cách làm; chưa bấm thì chưa gửi; bấm → gửi đúng địa chỉ đã hiện, hết nhắc', async () => {
    const { notice, sent, user } = await setup();
    const box = within(notice() as HTMLElement);
    expect(notice()?.textContent).toContain('chưa tạo PR bài học và chưa xoá branch trên remote');
    expect(box.getAllByText('https://github.com/team/web-shop.git')).toHaveLength(3);
    expect(box.getByText('https://github.com/me/web-shop.git')).toBeTruthy();
    expect(sent()).toEqual([]);
    await user.click(box.getByRole('button', { name: 'Xác nhận địa chỉ mới' }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(sent()).toEqual([{ projectId: WEB, ...ASK.now }]);
  });

  it('AC-10-71: bấm đúng lúc origin vừa đổi nữa → báo, đọc lại và hiện ngay địa chỉ mới; bấm lại thì xác nhận địa chỉ mới đó', async () => {
    const { notice, sent, origin, user } = await setup();
    const again = { ...ASK, now: { fetch: ASK.now.fetch, push: ['https://github.com/khac/web-shop.git'] } };
    origin(again);
    await user.click(within(notice() as HTMLElement).getByRole('button', { name: 'Xác nhận địa chỉ mới' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Địa chỉ origin vừa đổi nữa/);
    expect(await within(notice() as HTMLElement).findByText('https://github.com/khac/web-shop.git')).toBeTruthy();
    expect(within(notice() as HTMLElement).queryByText('https://github.com/me/web-shop.git')).toBeNull();
    await user.click(within(notice() as HTMLElement).getByRole('button', { name: 'Xác nhận địa chỉ mới' }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(sent()).toEqual([{ projectId: WEB, ...ASK.now }, { projectId: WEB, ...again.now }]);
  });

  it('AC-10-71: trả origin về địa chỉ cũ → lần đọc kế tiếp ô tự tắt, không cần xác nhận', async () => {
    const { notice, origin, user } = await setup();
    origin(undefined);
    await user.click(within(notice() as HTMLElement).getByRole('button', { name: 'Xác nhận địa chỉ mới' }));
    await waitFor(() => expect(notice()).toBeNull());
  });

  it('origin vừa đổi nữa → nói rõ, khung còn để xem lại; tiếng Nhật cũng có khung', async () => {
    const { notice, user } = await setup('vi', { 'project.confirmOrigin': () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'origin_changed' })); } });
    await user.click(within(notice() as HTMLElement).getByRole('button', { name: 'Xác nhận địa chỉ mới' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Địa chỉ origin vừa đổi nữa nên app chưa ghi gì. Hãy xem lại địa chỉ rồi xác nhận lại.');
    expect(notice()).not.toBeNull();
    cleanup();
    const ja = await setup('ja');
    expect(within(ja.notice() as HTMLElement).getByRole('button', { name: '新しいアドレスを確認' })).toBeTruthy();
  });
});
