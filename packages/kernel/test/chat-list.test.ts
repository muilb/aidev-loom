// T-04-19: `chat.list` (F04 R8) — tìm theo tiêu đề / tin nhắn đầu, phân trang cursor, chỉ session của workflow `chat`.
import type { ChatListItem } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { registerChatViewHandlers } from '../src/views/chat/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

type Page = { items: ChatListItem[]; nextCursor: string | null };
const list = (input: Record<string, unknown> = {}) => ch.call<Page>('chat.list', input);

/** Nhân bản một chat thật thành `n` chat (cùng snapshot), tin nhắn đầu `msg(i)`, updated_at = i. */
function cloneChats(templateId: string, n: number, msg: (i: number) => string): string[] {
  const ids: string[] = [];
  const t = ch.db.prepare('SELECT workflow_snapshot AS w, seq FROM sessions WHERE id = ?').get<{ w: string; seq: number }>(templateId);
  if (!t) throw new Error('không có chat mẫu');
  for (let i = 0; i < n; i++) {
    const id = `01JF${String(i).padStart(22, '0')}`;
    ch.db
      .prepare(
        `INSERT INTO sessions (id, seq, workflow_snapshot, title, request, params_json, state, waiting_for, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '{}', 'waiting', 'input', ?, ?)`,
      )
      .run(id, t.seq + 1000 + i, t.w, `Chat ${i}`, msg(i), i, i);
    ids.push(id);
  }
  return ids;
}

function harness() {
  ch = chatHarness({ register: (h) => registerChatViewHandlers(h.router) });
  return ch;
}

describe('kernel/views/chat — chat.list (T-04-19)', () => {
  it('AC-04-09: 200 chat, tìm một từ chỉ có trong tin nhắn đầu của 1 chat → chỉ còn chat đó', async () => {
    harness();
    const tpl = await ch.create('mẫu');
    await ch.settle();
    const ids = cloneChats(tpl.id, 200, (i) => (i === 137 ? 'hỏi về zebrafish trong test' : `câu hỏi số ${i}`));
    const { items, nextCursor } = await list({ query: 'zebrafish' });
    expect(items.map((c) => c.id)).toEqual([ids[137]]);
    expect(items[0]).toMatchObject({ title: 'Chat 137', firstMessage: 'hỏi về zebrafish trong test', state: 'waiting', waitingFor: 'input', archived: false });
    expect(nextCursor).toBeNull();
  });

  it('tìm theo tiêu đề; ký tự % _ được thoát; chỉ liệt kê chat (không có session workflow khác)', async () => {
    harness();
    const a = await ch.create('xin chào', { projectId: PROJECT_ID });
    await ch.call('session.create', { workflowId: 'ticket', params: { ticket: 'WEB-1' }, projectId: PROJECT_ID });
    await ch.settle();
    const all = await list();
    expect(all.items.map((c) => c.id)).toEqual([a.id]);
    expect(all.items[0]).toMatchObject({ projectId: PROJECT_ID, projectName: 'web-shop', firstMessage: 'xin chào' });
    expect((await list({ query: 'xin' })).items).toHaveLength(1);
    expect((await list({ query: '%' })).items).toHaveLength(0);
    expect((await list({ query: '_' })).items).toHaveLength(0);
  });

  it('INV-11: phân trang theo cursor, mới cập nhật trước, không trùng / sót; cursor hỏng → invalid_input', async () => {
    harness();
    const tpl = await ch.create('mẫu');
    await ch.settle();
    cloneChats(tpl.id, 120, (i) => `q ${i}`);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page = await list({ limit: 50, ...(cursor ? { cursor } : {}) });
      expect(page.items.length).toBeLessThanOrEqual(50);
      seen.push(...page.items.map((c) => c.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(121);
    expect(new Set(seen).size).toBe(121);
    expect(seen[0]).toBe(tpl.id);
    await expect(list({ cursor: 'rác' })).rejects.toMatchObject({ error: { code: 'invalid_input' } });
  });
});
