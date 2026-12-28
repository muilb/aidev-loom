// @vitest-environment jsdom
// Màn Sessions gắn vào khung F16 (C1): sidebar cây, session đang mở theo `useScreenLocation`, lệnh khung, Ctrl+F.
import type { Id, SessionDetail } from '@aidev/contracts';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, renderShellApp } from '../../../test/shell/helpers.tsx';
import { App } from '../../app/App.tsx';
import { createDevEngine, createFakeEngine } from '../../dev/fake-engine.ts';
import { createQueryClient } from '../../engine/query-client.ts';
import { createI18n } from '../../i18n/i18n.ts';
import { registerFakeSessions } from './fake/engine.ts';
import { fakeSession } from './fake/sessions.ts';
import { registerFakeTranscript } from './fake/transcript.ts';
import { fakeNode } from './fake/tree.ts';
import { installFakeLayout } from './test-utils.tsx';

beforeAll(() => {
  installFakeLayout(8000);
  installDomStubs();
});
afterEach(cleanup);

const RUN = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running' });
const FAIL1 = fakeSession({ n: 2, title: 'Sửa lỗi đăng nhập', state: 'failed', stateReason: 'interrupted', resumable: true });
const FAIL2 = fakeSession({ n: 3, title: 'Viết test giỏ hàng', state: 'failed', stateReason: 'interrupted', resumable: true });

function engineWith() {
  const engine = createFakeEngine();
  const details = new Map<Id, SessionDetail>([RUN, FAIL1, FAIL2].map((s) => [s.id, s]));
  const loose = [RUN, FAIL1, FAIL2].map((s, i) => fakeNode(i + 1, { id: s.id, title: s.title, state: s.state, workflowId: 'feature' }));
  registerFakeSessions(engine, { chats: 0, loose, projects: [] });
  registerFakeTranscript(engine, new Map());
  engine.handle('session.get', ({ sessionId }) => {
    const d = details.get(sessionId);
    if (!d) throw new Error('not found');
    return d;
  });
  return engine;
}

const tree = () => within(screen.getByRole('tree'));
const treeReady = () => screen.findByRole('treeitem', { name: /Thêm validate email/ }, { timeout: 5000 });

describe('Màn Sessions trong khung F16', () => {
  it('F01 R2, F03 R9: bấm session trong cây → khung chính mở session đó (useScreenLocation)', async () => {
    const user = userEvent.setup();
    await renderShellApp('vi', { engine: engineWith() });
    await treeReady();
    expect(await screen.findByText('Chọn một session hoặc Chats ở sidebar.')).toBeTruthy();
    await user.click(await treeReady());
    expect(await screen.findByRole('heading', { name: 'Thêm validate email' })).toBeTruthy();
    expect(tree().getByRole('treeitem', { name: /Thêm validate email/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('F16 R13: Ctrl+F focus ô tìm session trong sidebar (data-sidebar-search)', async () => {
    const user = userEvent.setup();
    await renderShellApp('vi', { engine: engineWith() });
    await treeReady();
    await user.keyboard('{Control>}f{/Control}');
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Tìm session' }));
  });

  it('F16 R20: "Xem" ở banner gián đoạn → lệnh sessions.showFailed → cây lọc Lỗi', async () => {
    const user = userEvent.setup();
    const engine = engineWith();
    await renderShellApp('vi', { engine });
    await user.click(await screen.findByRole('button', { name: 'Xem' }));
    await waitFor(() => expect(tree().queryByRole('treeitem', { name: /Thêm validate email/ })).toBeNull());
    expect(tree().getByRole('treeitem', { name: /Sửa lỗi đăng nhập/ })).toBeTruthy();
    expect(tree().getByRole('treeitem', { name: /Viết test giỏ hàng/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bộ lọc khác, đang lọc: Lỗi' }).textContent).toBe('Lỗi');
  });
});

describe('Màn Sessions trong cửa sổ phụ (F16 R12, T-16-11 phần UI)', () => {
  it('F01 R8: cửa sổ chính có bridge window.openSession → menu có "Mở trong cửa sổ mới", bấm gọi bridge', async () => {
    const opened: string[] = [];
    const g = globalThis as { aidev?: unknown };
    g.aidev = { window: { openSession: (id: string) => void opened.push(id) } };
    try {
      const user = userEvent.setup();
      await renderShellApp('vi', { engine: engineWith() });
      (await treeReady()).focus();
      await user.keyboard('{Shift>}{F10}{/Shift}');
      await user.click(await screen.findByRole('menuitem', { name: 'Mở trong cửa sổ mới' }));
      expect(opened).toEqual([RUN.id]);
      // F03 R1d: cùng việc ở menu "⋯" của header session đang mở.
      await user.click(tree().getByRole('treeitem', { name: /Sửa lỗi đăng nhập/ }));
      await user.click(await screen.findByRole('button', { name: 'Thao tác khác' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Mở trong cửa sổ mới' }));
      expect(opened).toEqual([RUN.id, FAIL1.id]);
    } finally {
      delete g.aidev;
    }
  });

  it('F01 R8: không có bridge (engine giả) → không có mục "Mở trong cửa sổ mới"', async () => {
    const user = userEvent.setup();
    await renderShellApp('vi', { engine: engineWith() });
    (await treeReady()).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('menuitem', { name: 'Đổi tên' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Mở trong cửa sổ mới' })).toBeNull();
  });

  it('F16 R12: cửa sổ phụ chỉ vẽ khung session đang mở — không cây, không menu mở cửa sổ', async () => {
    const g = globalThis as { aidev?: unknown };
    g.aidev = { window: { openSession: () => {} } };
    try {
      // Cửa sổ phụ không có thanh icon (renderShellApp chờ navigation) → dựng App trực tiếp.
      render(<App engine={engineWith()} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: RUN.id }} />);
      expect(await screen.findByRole('heading', { name: 'Thêm validate email' }, { timeout: 5000 })).toBeTruthy();
      expect(screen.queryByRole('tree')).toBeNull();
      expect(screen.queryByRole('searchbox', { name: 'Tìm session' })).toBeNull();
    } finally {
      delete g.aidev;
    }
  });
});

describe('Chạy lại ở menu cây (F01 R8, T-01-14)', () => {
  it('AC-01-07, Q6: Shift+F10 → Chạy lại → hộp thoại Session mới điền sẵn yêu cầu của session, không tạo session', async () => {
    const old = fakeSession({ n: 4, title: 'Sửa giỏ hàng', state: 'cancelled', request: 'Sửa lỗi giỏ hàng', workflow: { ...fakeSession().workflow, id: 'implement' } });
    const engine = createDevEngine();
    registerFakeSessions(engine, { chats: 0, loose: [fakeNode(4, { id: old.id, title: old.title, state: old.state, workflowId: 'implement' })], projects: [] });
    engine.handle('session.get', () => old);
    const user = userEvent.setup();
    await renderShellApp('vi', { engine });
    (await screen.findByRole('treeitem', { name: /Sửa giỏ hàng/ }, { timeout: 5000 })).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await screen.findByRole('menu');
    for (let i = 0; i < 10 && document.activeElement?.textContent !== 'Chạy lại'; i++) await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', {}, { timeout: 5000 });
    expect(await within(dialog).findByDisplayValue('Sửa lỗi giỏ hàng')).toBeTruthy();
    expect(engine.calls.map((c) => c.name)).not.toContain('session.create');
  });
});
