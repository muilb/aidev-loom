// @vitest-environment jsdom
import type { ChatListItem, SessionNode } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeChat, registerFakeChatList } from '../fake/chats.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatsList } from './ChatsList.tsx';
import { CHAT_REFETCH_DEBOUNCE_MS } from './useChatList.ts';
import { CHAT_TITLE_MAX, defaultChatTitle } from './model.ts';

beforeAll(() => installFakeLayout(8000));
afterEach(cleanup);

const NEEDLE = 'zeppelin';
/** 200 chat; chat 137 có từ hiếm ở cuối tin nhắn đầu (sau 60 ký tự → không nằm trong tiêu đề). */
function chats200(): ChatListItem[] {
  return Array.from({ length: 200 }, (_, i) =>
    fakeChat(
      i,
      i === 137
        ? `Giải thích giúp mình luồng đăng nhập của web-shop hoạt động thế nào, đặc biệt phần ${NEEDLE}`
        : `Câu hỏi số ${i} về module thanh toán`,
    ),
  );
}

function setup(chats = chats200(), lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  registerFakeChatList(engine, chats);
  const onOpen = vi.fn();
  return { ...renderWithEngine(<ChatsList onOpen={onOpen} />, { engine, lng }), onOpen };
}

const items = () => within(screen.getByRole('list')).getAllByRole('listitem');

describe('Danh sách Chats (F04 R8)', () => {
  it('AC-04-09: 200 chat, tìm một từ chỉ có trong tin nhắn đầu của 1 chat → danh sách chỉ còn chat đó', async () => {
    const user = userEvent.setup();
    const { engine } = setup();
    await waitFor(() => expect(items()).toHaveLength(50));
    expect(screen.getByRole('button', { name: 'Tải thêm' })).toBeTruthy();

    await user.type(screen.getByRole('searchbox', { name: 'Tìm chat' }), NEEDLE);
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(items()[0]?.textContent).toContain(NEEDLE);
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
    // Engine lọc (không lọc ở UI): lần gọi cuối mang đúng từ khoá, gõ nhanh chỉ hỏi một lần sau debounce.
    const calls = engine.calls.filter((c) => c.name === 'chat.list');
    expect(calls.at(-1)?.input).toMatchObject({ query: NEEDLE });
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  it('AC-04-09: tiêu đề mặc định = 60 ký tự đầu của tin nhắn đầu', () => {
    const first = 'Giải thích giúp mình luồng đăng nhập của web-shop hoạt động thế nào, đặc biệt phần zeppelin';
    const title = defaultChatTitle(first);
    expect(Array.from(title).length).toBeLessThanOrEqual(CHAT_TITLE_MAX);
    expect(first.startsWith(title)).toBe(true);
    expect(title).not.toContain(NEEDLE);
    expect(defaultChatTitle('  một\n\nhai   ba ')).toBe('một hai ba');
    expect(Array.from(defaultChatTitle('😀'.repeat(80)))).toHaveLength(CHAT_TITLE_MAX);
  });

  it('F04 R8: "Tải thêm" lấy trang tiếp theo cursor; bấm mục → mở chat', async () => {
    const user = userEvent.setup();
    const { onOpen } = setup();
    await waitFor(() => expect(items()).toHaveLength(50));
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(items()).toHaveLength(100));
    await user.click(within(items()[3] as HTMLElement).getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith(fakeChat(3, '').id);
  });

  it('F04 R2b, NFR-09: chat chờ lượt sau là ○ rảnh, đang trả lời là ▶ — trình đọc màn hình đọc tên trạng thái', async () => {
    setup([fakeChat(1, 'Hỏi A'), fakeChat(2, 'Hỏi B', { state: 'running', waitingFor: null })]);
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(screen.getByRole('button', { name: /^rảnh: Hỏi A/ }).textContent).toContain('○');
    expect(screen.getByRole('button', { name: /^Đang chạy: Hỏi B/ }).textContent).toContain('▶');
  });

  it('NFR-10: không có kết quả → thông báo theo ngôn ngữ (ja)', async () => {
    const user = userEvent.setup();
    setup([fakeChat(1, 'Hỏi A')], 'ja');
    await waitFor(() => expect(items()).toHaveLength(1));
    await user.type(screen.getByRole('searchbox', { name: 'チャットを検索' }), 'xyz');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('「xyz」に一致するチャットはありません。'));
  });

  it('F04 R8, F01 R12: session_upsert của chat trên topic sessions → danh sách làm mới (gộp); upsert session thường → không', async () => {
    const chats = [fakeChat(1, 'Hỏi A')];
    const { engine } = setup(chats);
    await waitFor(() => expect(items()).toHaveLength(1));
    const node = (id: string, workflowId: string, title: string): SessionNode => ({
      id, seq: 9, title, workflowId, workflowTitle: workflowId, state: 'running', waitingFor: null, queueReason: null, resumable: false,
      childCount: 0, needsYouDescendant: false, pinned: false, archived: false, updatedAt: 1, branch: null, prUrl: null,
    });
    const listCalls = () => engine.calls.filter((c) => c.name === 'chat.list').length;
    const before = listCalls();

    act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId: null, parentId: null, node: node(fakeChat(50, '').id, 'feature', 'S') }]));
    await new Promise((r) => setTimeout(r, CHAT_REFETCH_DEBOUNCE_MS + 50));
    expect(listCalls()).toBe(before);

    chats.unshift(fakeChat(2, 'Hỏi B mới'));
    act(() => {
      for (let i = 0; i < 5; i++) engine.emit('sessions', [{ type: 'session_upsert', projectId: null, parentId: null, node: node(fakeChat(2, '').id, 'chat', 'Hỏi B mới') }]);
    });
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(listCalls()).toBe(before + 1);
    expect(engine.subscriberCount('sessions')).toBe(1);
  });
});
