// @vitest-environment jsdom
// T-12-69 (F12 R3): project thêm lúc remote không trả lời, sau đó remote cho biết branch mặc định khác → tab Tổng quan nhắc, người dùng chọn.
import { ApiFailure, apiError, type ApiOutput, type Project } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../src/screens/projects/fake.ts';
import { LIST_REREAD_MS } from '../src/screens/projects/hooks.ts';
import { fakeNode } from '../src/screens/sessions/fake/tree.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
const { webShop: WEB } = FAKE_PROJECT_IDS;

async function setup(lng: 'vi' | 'ja' = 'vi', over: FakeHandlers = {}, suggestedBase: string | null = 'trunk') {
  const store = createFakeProjects(defaultFakeProjects().map((p) => (p.id === WEB && suggestedBase !== null ? { ...p, suggestedBase } : p)));
  const { engine } = await renderInShell({ ...store.handlers, ...seededSettings({ lastScreen: 'projects', projects: { projectId: WEB, tab: 'overview' } }, lng).handlers, ...over }, lng);
  const name = lng === 'vi' ? 'Branch base mặc định' : '既定のベースブランチ';
  await screen.findByRole('textbox', { name: lng === 'vi' ? 'Tên hiển thị' : '表示名' });
  const sent = () => engine.calls.filter((c) => c.name === 'project.update' || c.name === 'project.fetch').map((c) => [c.name, c.input]);
  return { engine, sent, name, notice: () => screen.queryByRole('region', { name }), user: userEvent.setup() };
}

describe('nhắc khi branch mặc định của remote khác branch đang dùng', () => {
  it('nói rõ hai branch và lý do, chưa bấm thì chưa gửi gì; bấm "Đổi sang trunk" → đổi rồi fetch, hết nhắc', async () => {
    const { notice, sent, user } = await setup();
    const box = within(notice() as HTMLElement);
    expect(box.getByText('Branch mặc định của remote là "trunk", project này đang dùng "main".')).toBeTruthy();
    expect(box.getByText('Lúc thêm project, remote không trả lời nên app chọn branch theo dữ liệu trên máy.')).toBeTruthy();
    expect(sent()).toEqual([]);
    await user.click(box.getByRole('button', { name: 'Đổi sang trunk' }));
    await waitFor(() => expect(notice()).toBeNull());
    await waitFor(() => expect(sent()).toEqual([['project.update', { projectId: WEB, baseBranch: 'trunk' }], ['project.fetch', { projectId: WEB }]]));
    expect(screen.getByRole('textbox', { name: 'Branch base mặc định' })).toHaveProperty('value', 'trunk');
  });

  it('"Giữ main" → hết nhắc, không fetch', async () => {
    const { notice, sent, user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Giữ main' }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(sent()).toEqual([['project.update', { projectId: WEB, baseBranch: 'main' }]]);
  });

  it('chỉ sửa tên rồi Lưu → không gửi branch, lời nhắc còn nguyên', async () => {
    const { notice, sent, user } = await setup();
    await user.type(screen.getByRole('textbox', { name: 'Tên hiển thị' }), ' 2');
    await user.click(screen.getByRole('button', { name: /^Lưu/ }));
    await waitFor(() => expect(sent()).toEqual([['project.update', { projectId: WEB, name: 'web-shop 2' }]]));
    expect(notice()).not.toBeNull();
  });

  it('tên branch từ remote có ký tự ẩn thì hiện rõ, gửi đi vẫn nguyên tên', async () => {
    const { sent, user } = await setup('vi', {}, 'tr\u202eunk');
    await user.click(screen.getByRole('button', { name: 'Đổi sang tr⟨U+202E⟩unk' }));
    await waitFor(() => expect(sent()[0]).toEqual(['project.update', { projectId: WEB, baseBranch: 'tr\u202eunk' }]));
  });

  it('đổi lỗi → báo lỗi, lời nhắc còn để bấm lại', async () => {
    const { notice, sent, user } = await setup('vi', { 'project.update': () => { throw new ApiFailure(apiError('internal', 'x')); } });
    await user.click(screen.getByRole('button', { name: 'Đổi sang trunk' }));
    expect(await within(notice() as HTMLElement).findByText(/internal/)).toBeTruthy();
    expect(sent()).toHaveLength(1);
  });

  /** Danh sách của engine mà test đổi được, và số lần app đọc nó. */
  async function late(first: Partial<Project>) {
    let web = first;
    const store = createFakeProjects(defaultFakeProjects());
    const list = store.handlers['projects.list'] as () => ApiOutput<'projects.list'>;
    const read = () => ({ items: list().items.map((i) => (i.project.id === WEB ? { ...i, project: { ...i.project, ...web } } : i)) });
    const view = await setup('vi', { ...store.handlers, 'projects.list': read }, null);
    const { engine } = view;
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'projects.health')).toBe(true));
    await pause();
    const start = engine.calls.length;
    return {
      ...view,
      reads: () => engine.calls.slice(start).filter((c) => c.name === 'projects.list').length,
      answer: () => void (web = { suggestedBase: 'trunk' }),
      news: (projectId: string = WEB) => act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId, parentId: null, node: fakeNode(1) }])),
    };
  }
  const pause = (ms = 100) => act(() => new Promise((r) => setTimeout(r, ms)));

  it('remote trả lời sau lúc đã mở Tổng quan → tin kế tiếp về session của project làm hiện lời nhắc, rồi thôi đọc; tin của project khác thì không đọc', async () => {
    const { notice, reads, answer, news } = await late({ baseUnconfirmed: true });
    answer();
    news(FAKE_PROJECT_IDS.api);
    await pause();
    expect([reads(), notice()]).toEqual([0, null]);
    await pause(LIST_REREAD_MS);
    news();
    await waitFor(() => expect(notice()).not.toBeNull());
    await pause(LIST_REREAD_MS);
    news();
    await pause();
    expect(reads()).toBe(1);
  }, 15_000);

  it('đang ở màn khác thì tin về session không làm đọc danh sách; quay lại thì đọc đúng một lần', async () => {
    const { notice, reads, answer, news } = await late({ baseUnconfirmed: true });
    fireEvent.keyDown(window, { key: '1', ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Tên hiển thị' })).toBeNull());
    const before = reads();
    answer();
    news();
    await pause(LIST_REREAD_MS + 100);
    news();
    await pause();
    expect(reads()).toBe(before);
    fireEvent.keyDown(window, { key: '3', ctrlKey: true });
    await waitFor(() => expect(notice()).not.toBeNull());
    await pause(LIST_REREAD_MS);
    expect(reads()).toBe(before + 1);
  }, 15_000);

  it('project không chờ hỏi lại thì tin về session không làm đọc danh sách', async () => {
    const { reads, news } = await late({});
    news();
    await pause();
    expect(reads()).toBe(0);
  });

  it('không có gì để nhắc thì không hiện; tiếng Nhật', async () => {
    const none = await setup('vi', {}, null);
    expect(none.notice()).toBeNull();
    cleanup();
    await setup('ja');
    expect(screen.getByText('リモートの既定ブランチは「trunk」ですが、このプロジェクトは「main」を使っています。')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'trunk に変更' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'main のまま使う' })).toBeTruthy();
  });
});
