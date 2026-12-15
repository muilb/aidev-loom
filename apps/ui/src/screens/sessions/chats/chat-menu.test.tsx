// @vitest-environment jsdom
// Menu Đổi tên / Lưu trữ của danh sách Chats (F04 R8, B1 chạy thử Phase 1): chat không nằm trong cây (F01 R2) nên đây là
// chỗ duy nhất thao tác trên chat.
import type { ChatListItem } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeChat, registerFakeChatList } from '../fake/chats.ts';
import { fakeSession } from '../fake/sessions.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { chatMenuActions } from './ChatMenu.tsx';
import { archiveNeedsConfirm } from './ChatOverlays.tsx';
import { ChatsList } from './ChatsList.tsx';

beforeAll(() => installFakeLayout(8000));
afterEach(cleanup);

const IDLE = fakeChat(1, 'Hỏi A rảnh');
const RUNNING = fakeChat(2, 'Hỏi B đang trả lời', { state: 'running', waitingFor: null });
const ARCHIVED = fakeChat(3, 'Hỏi C đã cất', { archived: true });

function setup(chats: ChatListItem[] = [IDLE, RUNNING, ARCHIVED], lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  registerFakeChatList(engine, chats);
  const calls: { name: string; input: unknown }[] = [];
  engine.handle('session.rename', (input) => {
    calls.push({ name: 'session.rename', input });
    return { session: fakeSession({ chat: true }) };
  });
  engine.handle('session.archive', (input) => {
    calls.push({ name: 'session.archive', input });
    return { session: fakeSession({ chat: true }) };
  });
  renderWithEngine(<ChatsList onOpen={() => {}} />, { engine, lng });
  return { engine, calls, user: userEvent.setup() };
}

const item = (title: RegExp) => within(screen.getByRole('list')).getByRole('button', { name: title });
const menuItems = async () => [...(await screen.findByRole('menu')).querySelectorAll('[role="menuitem"]')].map((e) => e.textContent);

describe('menu của danh sách Chats (F04 R8)', () => {
  it('chuột phải một chat → Đổi tên, Lưu trữ; đổi tên gọi session.rename đúng chat', async () => {
    const { user, calls } = setup();
    await waitFor(() => expect(item(/Hỏi A rảnh/)).toBeTruthy());
    fireEvent.contextMenu(item(/Hỏi A rảnh/), { clientX: 40, clientY: 60 });
    expect(await menuItems()).toEqual(['Đổi tên', 'Lưu trữ']);
    await user.click(screen.getByRole('menuitem', { name: 'Đổi tên' }));
    expect(await screen.findByRole('dialog', { name: 'Đổi tên chat' })).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Tên mới' });
    await user.clear(input);
    await user.type(input, 'Luồng đăng nhập{Enter}');
    await waitFor(() => expect(calls).toEqual([{ name: 'session.rename', input: { sessionId: IDLE.id, title: 'Luồng đăng nhập' } }]));
  });

  it('chat rảnh: Lưu trữ gọi ngay session.archive, không hỏi (Shift+F10 mở menu)', async () => {
    const { user, calls } = setup();
    await waitFor(() => expect(item(/Hỏi A rảnh/)).toBeTruthy());
    item(/Hỏi A rảnh/).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: 'Lưu trữ' }));
    await waitFor(() => expect(calls).toEqual([{ name: 'session.archive', input: { sessionId: IDLE.id, archived: true } }]));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('chat đang trả lời: Lưu trữ hỏi xác nhận (như F01 R8); Quay lại → không gọi lệnh; đồng ý → một session.archive', async () => {
    const { user, calls } = setup();
    await waitFor(() => expect(item(/Hỏi B/)).toBeTruthy());
    item(/Hỏi B/).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(await screen.findByRole('menuitem', { name: 'Lưu trữ' }));
    expect(await screen.findByRole('alertdialog', { name: 'Chat đang trả lời' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Quay lại' }));
    expect(calls).toEqual([]);

    item(/Hỏi B/).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(await screen.findByRole('menuitem', { name: 'Lưu trữ' }));
    await user.click(await screen.findByRole('button', { name: 'Dừng và lưu trữ' }));
    await waitFor(() => expect(calls).toEqual([{ name: 'session.archive', input: { sessionId: RUNNING.id, archived: true } }]));
  });

  it('chat đã lưu trữ chỉ còn Đổi tên; lệnh lỗi → báo theo mã', async () => {
    const { engine, user } = setup();
    engine.handle('session.rename', () => {
      throw new Error('boom');
    });
    await waitFor(() => expect(item(/Hỏi C/)).toBeTruthy());
    fireEvent.contextMenu(item(/Hỏi C/));
    expect(await menuItems()).toEqual(['Đổi tên']);
    await user.click(screen.getByRole('menuitem', { name: 'Đổi tên' }));
    await user.type(await screen.findByRole('textbox', { name: 'Tên mới' }), ' mới{Enter}');
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Không thực hiện được/);
  });

  it('NFR-10: menu và hộp xác nhận theo ngôn ngữ (ja)', async () => {
    const { user } = setup([RUNNING], 'ja');
    await waitFor(() => expect(item(/Hỏi B/)).toBeTruthy());
    fireEvent.contextMenu(item(/Hỏi B/));
    expect(await menuItems()).toEqual(['名前を変更', 'アーカイブ']);
    await user.click(screen.getByRole('menuitem', { name: 'アーカイブ' }));
    expect(await screen.findByRole('alertdialog', { name: '応答中のチャット' })).toBeTruthy();
  });

  it('mục menu và điều kiện xác nhận theo trạng thái chat', () => {
    expect(chatMenuActions(IDLE)).toEqual(['rename', 'archive']);
    expect(chatMenuActions(ARCHIVED)).toEqual(['rename']);
    expect(archiveNeedsConfirm(IDLE)).toBe(false);
    expect(archiveNeedsConfirm(RUNNING)).toBe(true);
    expect(archiveNeedsConfirm({ state: 'queued', waitingFor: null })).toBe(true);
    expect(archiveNeedsConfirm({ state: 'failed', waitingFor: null })).toBe(false);
  });
});
