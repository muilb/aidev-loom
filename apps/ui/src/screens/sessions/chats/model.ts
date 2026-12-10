// Danh sách Chats (F04 R8): tiêu đề mặc định = 60 ký tự đầu của tin nhắn đầu.
import { CHAT_WORKFLOW_ID, type ChatListItem } from '@aidev/contracts';
import { displayState, type DisplayState } from '../common/status.ts';

/** Số ký tự (code point) của tiêu đề mặc định. */
export const CHAT_TITLE_MAX = 60;

/** 60 ký tự đầu của tin nhắn đầu, gộp khoảng trắng / xuống dòng; không cắt đôi cặp surrogate (emoji). */
export function defaultChatTitle(firstMessage: string): string {
  const flat = firstMessage.replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, CHAT_TITLE_MAX).join('').trimEnd();
}

/** Trạng thái hiển thị của một mục chat: `waiting(input)` là "rảnh" (F04 R2b). */
export function chatItemState(c: Pick<ChatListItem, 'state' | 'waitingFor'>): DisplayState {
  return displayState({ ...c, workflowId: CHAT_WORKFLOW_ID });
}
