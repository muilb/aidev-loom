// `chat.list` giả (F04 R8): lọc theo tiêu đề / tin nhắn đầu (không phân biệt hoa thường), trang theo cursor `l:<n>`.
import type { ChatListItem } from '@aidev/contracts';
import type { FakeEngine } from '../../../dev/fake-engine.ts';
import { defaultChatTitle } from '../chats/model.ts';
import { fakeId } from './transcript.ts';

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

/** Một chat giả; tiêu đề mặc định = 60 ký tự đầu của tin nhắn đầu. */
export function fakeChat(n: number, firstMessage: string, patch: Partial<ChatListItem> = {}): ChatListItem {
  return {
    id: fakeId(5000 + n),
    title: defaultChatTitle(firstMessage),
    projectId: null,
    projectName: null,
    state: 'waiting',
    waitingFor: 'input',
    firstMessage: firstMessage.slice(0, 200),
    archived: false,
    updatedAt: T0 - n * 60_000,
    ...patch,
  };
}

export function registerFakeChatList(engine: FakeEngine, chats: readonly ChatListItem[]): void {
  engine.handle('chat.list', (input) => {
    const q = input.query?.trim().toLowerCase();
    const hit = q ? chats.filter((c) => c.title.toLowerCase().includes(q) || c.firstMessage.toLowerCase().includes(q)) : chats;
    const start = input.cursor ? Number(input.cursor.slice(2)) : 0;
    const limit = input.limit ?? 50;
    const end = start + limit;
    return { items: hit.slice(start, end), nextCursor: end < hit.length ? `l:${end}` : null };
  });
}
