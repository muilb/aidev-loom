// @vitest-environment jsdom
// T-16-13: banner "N session bị gián đoạn" khi mở app (F16 R20).
import { ApiFailure, apiError, type SessionDetail, type SessionNode, type SessionState } from '@aidev/contracts';
import { cleanup, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useScreenLocation, useShortcutCommand } from '../../src/shell/context.tsx';
import { CMD_SESSIONS_SHOW_FAILED, findInterrupted } from '../../src/shell/InterruptedBanner.tsx';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const ID = (n: number) => `01JBZ8Q3W5V6X7Y8Z9A0B1C2D${n}`;

function node(id: string, state: SessionState, children: SessionNode[] = []): SessionNode {
  return {
    id,
    seq: 1,
    title: 'Viết unit test',
    workflowId: 'chat',
    workflowTitle: 'Chat',
    state,
    waitingFor: null,
    queueReason: null,
    resumable: false,
    childCount: children.length,
    needsYouDescendant: false,
    pinned: false,
    archived: false,
    updatedAt: 1,
    branch: null,
    prUrl: null,
    ...(children.length > 0 ? { children: children.map(({ children: _c, ...rest }) => rest) } : {}),
  };
}

function detail(id: string, over: Partial<SessionDetail>): SessionDetail {
  return {
    id,
    seq: 1,
    title: 'Viết unit test',
    projectId: null,
    parentId: null,
    workflow: { id: 'chat', title: 'Chat', source: 'built-in', hash: 'a'.repeat(64) },
    request: null,
    params: {},
    state: 'failed',
    stateReason: 'interrupted',
    waitingFor: null,
    queueReason: null,
    resumable: true,
    currentStepId: 'chat',
    iteration: 1,
    budget: { tokens: 300_000, turns: 40, minutes: null },
    usage: { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    agent: null,
    isolationLevel: 'A',
    pinned: false,
    archived: false,
    createdAt: 1,
    updatedAt: 2,
    endedAt: null,
    ...over,
  };
}

/** 1 = interrupted (gốc), 2 = interrupted (con), 3 = failed vì lý do khác, 4 = interrupted nhưng không resumable. */
function engineWith(interrupted: number[]) {
  const engine = createFakeEngine();
  const details: Record<string, SessionDetail> = {
    [ID(1)]: detail(ID(1), {}),
    [ID(2)]: detail(ID(2), {}),
    [ID(3)]: detail(ID(3), { stateReason: 'step_failed' }),
    [ID(4)]: detail(ID(4), { resumable: false }),
  };
  engine.handle('session.tree', ({ filter }) => {
    expect(filter).toBe('failed');
    const roots = [node(ID(1), 'failed'), node(ID(9), 'running', [node(ID(2), 'failed')]), node(ID(3), 'failed'), node(ID(4), 'failed')].filter(
      (n) => n.id !== ID(1) || interrupted.includes(1),
    );
    return { chats: 0, loose: { roots, nextCursor: null }, projects: [] };
  });
  engine.handle('session.get', ({ sessionId }) => {
    const d = details[sessionId];
    if (!d || (sessionId === ID(2) && !interrupted.includes(2))) throw new ApiFailure(apiError('not_found', 'session'));
    return d;
  });
  return engine;
}

function SessionsProbe() {
  const [loc] = useScreenLocation();
  useShortcutCommand(CMD_SESSIONS_SHOW_FAILED, () => {
    (globalThis as { __filter?: string }).__filter = 'failed';
  });
  return <output aria-label="open-session">{loc ?? 'empty'}</output>;
}

async function withProbe(run: () => Promise<void>): Promise<void> {
  const def = getScreen('sessions');
  const original = def.component;
  (def as { component: unknown }).component = SessionsProbe;
  try {
    await run();
  } finally {
    (def as { component: unknown }).component = original;
    delete (globalThis as { __filter?: string }).__filter;
  }
}

/** Engine điền `stateReason` / `resumable` vào node của cây (F16 R20): không cần `session.get`. */
function engineWithTreeFields() {
  const engine = createFakeEngine();
  const withFields = (n: SessionNode, stateReason: SessionNode['stateReason'], resumable: boolean): SessionNode => ({ ...n, stateReason, resumable });
  engine.handle('session.tree', () => ({
    chats: 0,
    loose: {
      roots: [
        withFields(node(ID(1), 'failed'), 'interrupted', true),
        { ...node(ID(9), 'running'), childCount: 1, children: [{ ...node(ID(2), 'failed'), stateReason: 'interrupted', resumable: true }] },
        withFields(node(ID(3), 'failed'), 'step_failed', true),
        withFields(node(ID(4), 'failed'), 'interrupted', false),
      ],
      nextCursor: null,
    },
    projects: [],
  }));
  return engine;
}

describe('F16 R20: banner session gián đoạn', () => {
  it('đếm từ cây đã tải (SessionNode.stateReason + resumable), không gọi session.get từng session', async () => {
    const engine = engineWithTreeFields();
    expect(await findInterrupted(engine)).toEqual([ID(1), ID(2)]);
    expect(engine.calls.map((c) => c.name)).toEqual(['session.tree']);
  });


  it('node chưa có stateReason / resumable (engine cũ) → dự phòng session.get; chỉ đếm failed + interrupted + resumable (cả con)', async () => {
    expect(await findInterrupted(engineWith([1, 2]))).toEqual([ID(1), ID(2)]);
    expect(await findInterrupted(engineWith([]))).toEqual([]);
    expect(await findInterrupted(createFakeEngine())).toEqual([]);
  });

  it('N session → banner trên khung chính; Xem mở Sessions lọc Lỗi; đóng được; không tự chạy lại', async () => {
    await withProbe(async () => {
      const engine = engineWith([1, 2]);
      await renderShellApp('vi', { engine });
      const user = userEvent.setup();
      expect(await screen.findByText('2 session bị gián đoạn khi thoát app')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Audit' }));
      expect(screen.getByText('2 session bị gián đoạn khi thoát app')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Xem' }));
      expect(screen.getByRole('button', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page');
      expect((globalThis as { __filter?: string }).__filter).toBe('failed');
      await user.click(screen.getByRole('button', { name: 'Đóng thông báo' }));
      expect(screen.queryByText(/bị gián đoạn/)).toBeNull();
      // Không gọi lệnh chạy lại nào (01 §7.2).
      expect(engine.calls.map((c) => c.name).filter((n) => n.startsWith('session.') && !['session.tree', 'session.get'].includes(n))).toEqual([]);
    });
  });

  it('1 session → Xem mở đúng session đó; JA', async () => {
    await withProbe(async () => {
      await renderShellApp('ja', { engine: engineWith([1]) });
      const user = userEvent.setup();
      expect(await screen.findByText('アプリ終了時に 1 件のセッションが中断されました')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: '表示' }));
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe(ID(1));
    });
  });

  it('không có session gián đoạn → không có banner', async () => {
    await renderShellApp('vi', { engine: engineWith([]) });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/bị gián đoạn/)).toBeNull();
  });
});
