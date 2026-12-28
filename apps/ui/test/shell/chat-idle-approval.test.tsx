// @vitest-environment jsdom
// T-04-27, AC-04-06 (UI, engine giả): 3 chat chờ lượt sau + 1 approval. Badge Cần bạn lấy số từ topic `approvals` (engine
// không tính chat, T-04-26) nên là 1; 3 chat ở danh sách Chats hiện `○` "rảnh", không phải `●` "đang chờ".
import { act, cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import { fakeChat, registerFakeChatList } from '../../src/screens/sessions/fake/chats.ts';
import { registerFakeSessions } from '../../src/screens/sessions/fake/engine.ts';
import { fakeNode } from '../../src/screens/sessions/fake/tree.ts';
import { installFakeLayout } from '../../src/screens/sessions/test-utils.tsx';
import { STATUS_FLUSH_MS } from '../../src/shell/status/useCoalescedTopic.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

// Cây và danh sách Chats là danh sách ảo: jsdom không có layout nên phải khai chiều cao giả.
beforeAll(() => {
  installDomStubs();
  installFakeLayout(8000);
});
afterEach(cleanup);

const CHATS = ['Hỏi A về repo', 'Hỏi B về repo', 'Hỏi C về repo'];

describe('Chat rảnh không tính vào Cần bạn (F04 R2b)', () => {
  it('AC-04-06 (UI): 3 chat waiting(input) + 1 approval → badge Cần bạn = 1, 3 chat hiện ○ rảnh ở danh sách Chats', async () => {
    const user = userEvent.setup();
    const engine = createFakeEngine();
    // Cây: 3 chat (chỉ là số đếm ở mục Chats) + 1 session đang chờ duyệt.
    registerFakeSessions(engine, { chats: 3, loose: [fakeNode(1, { title: 'Chờ duyệt plan', state: 'waiting', waitingFor: 'approval', workflowId: 'implement' })], projects: [] });
    registerFakeChatList(engine, CHATS.map((m, i) => fakeChat(i, m)));
    await renderShellApp('vi', { engine });
    await act(async () => engine.emit('approvals', [{ type: 'approvals', pending: 1 }]));
    await act(() => new Promise((r) => setTimeout(r, STATUS_FLUSH_MS + 20)));

    const needsYou = screen.getByRole('navigation', { name: 'Điều hướng chính' }).querySelector('[data-screen="needsYou"]');
    expect(needsYou?.querySelector('[data-testid="needs-you-badge"]')?.textContent).toBe('1');
    expect(needsYou?.getAttribute('aria-label')).toBe('Cần bạn, 1 việc đang chờ');

    await user.click(await screen.findByRole('treeitem', { name: /^Chats\s*3$/ }));
    const rows = within(await screen.findByRole('list', { name: 'Chats' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    for (const [i, row] of rows.entries()) {
      expect(within(row).getByRole('button', { name: new RegExp(`^rảnh: ${CHATS[i]}`) })).toBeTruthy();
      expect(row.textContent).toContain('○');
      expect(row.textContent).not.toContain('●');
    }
  });
});
