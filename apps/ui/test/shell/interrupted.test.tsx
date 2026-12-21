// @vitest-environment jsdom
// T-16-13, T-16-26: banner session dừng vì thoát app (F16 R20): đếm, Xem, "Chạy tiếp tất cả", "Tiếp tục tất cả".
import { ApiFailure, apiError, type SessionDetail, type SessionNode, type SessionState } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeEngine } from '../../src/dev/fake-engine.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useScreenLocation, useShortcutCommand } from '../../src/shell/context.tsx';
import { CMD_SESSIONS_SHOW_FAILED } from '../../src/shell/InterruptedBanner.tsx';
import { findStoppedSessions } from '../../src/shell/resumable-sessions.ts';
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
  engine.handle('session.tree', () => {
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

const ids = async (engine: FakeEngine) => (await findStoppedSessions(engine)).map((s) => s.id);

describe('F16 R20: banner session gián đoạn', () => {
  it('đếm từ cây đã tải (SessionNode.stateReason + resumable), không gọi session.get từng session', async () => {
    const engine = engineWithTreeFields();
    expect(await ids(engine)).toEqual([ID(1), ID(2)]);
    expect(engine.calls.map((c) => c.name)).toEqual(['session.tree', 'chat.list']);
  });

  it('node chưa có stateReason / resumable (engine cũ) → dự phòng session.get; chỉ đếm failed + interrupted + resumable (cả con)', async () => {
    expect(await ids(engineWith([1, 2]))).toEqual([ID(1), ID(2)]);
    expect(await ids(engineWith([]))).toEqual([]);
    expect(await ids(createFakeEngine())).toEqual([]);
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

/** Session trong cây có đủ trường như engine thật. */
const stopped = (n: number, title: string, over: Partial<SessionNode>): SessionNode => ({ ...node(ID(n), over.state ?? 'failed'), title, stateReason: null, pauseReason: null, resumable: true, ...over });
const interrupted = (n: number, title: string) => stopped(n, title, { stateReason: 'interrupted' });
const paused = (n: number, title: string, pauseReason: SessionNode['pauseReason'] = 'app_quit') => stopped(n, title, { state: 'paused', pauseReason });

function engineWithNodes(roots: SessionNode[]): FakeEngine {
  const engine = createFakeEngine();
  engine.handle('session.tree', () => ({ chats: 0, loose: { roots, nextCursor: null }, projects: [] }));
  engine.handle('chat.list', () => ({ items: [], nextCursor: null }));
  return engine;
}

const resumed = (engine: FakeEngine) => engine.calls.filter((c) => c.name === 'session.resume').map((c) => c.input);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const upsert = (n: SessionNode) => [{ type: 'session_upsert' as const, projectId: null, parentId: null, node: n }];

describe('F16 R20 Phase 2 (T-16-26): chạy tiếp cả nhóm', () => {
  it('AC-16-14: "Chạy tiếp tất cả" gọi session.resume cho từng session gián đoạn, từ bước đang dở; xong hết → banner đóng', async () => {
    const engine = engineWithNodes([interrupted(1, 'Sửa login'), interrupted(2, 'Viết test'), paused(3, 'Người dùng dừng', 'user')]);
    engine.handle('session.resume', ({ sessionId }) => ({ session: detail(sessionId, { state: 'queued', stateReason: null, resumable: false }) }));
    await renderShellApp('vi', { engine });
    expect(await screen.findByText('2 session bị gián đoạn khi thoát app')).toBeTruthy();
    expect(screen.queryByText(/tạm dừng khi thoát app/)).toBeNull();
    expect(resumed(engine)).toEqual([]);
    await userEvent.click(button('Chạy tiếp tất cả'));
    await waitFor(() => expect(screen.queryByText(/bị gián đoạn/)).toBeNull());
    expect(resumed(engine)).toEqual([{ sessionId: ID(1) }, { sessionId: ID(2) }]);
  });

  it('AC-16-13: session paused vì thoát app nằm cùng banner; "Tiếp tục tất cả" chỉ chạy nhóm đó, không đụng session người dùng tự dừng', async () => {
    const engine = engineWithNodes([interrupted(1, 'Sửa login'), paused(2, 'Viết test'), paused(3, 'Đổi API'), paused(4, 'Người dùng dừng', 'user')]);
    engine.handle('session.resume', ({ sessionId }) => ({ session: detail(sessionId, { state: 'queued', stateReason: null }) }));
    await renderShellApp('vi', { engine });
    const banner = await screen.findByRole('region', { name: 'Session dừng khi thoát app' });
    expect(within(banner).getByText('1 session bị gián đoạn khi thoát app')).toBeTruthy();
    expect(within(banner).getByText('2 session tạm dừng khi thoát app')).toBeTruthy();
    await userEvent.click(button('Tiếp tục tất cả'));
    await waitFor(() => expect(screen.queryByText(/tạm dừng khi thoát app/)).toBeNull());
    expect(resumed(engine)).toEqual([{ sessionId: ID(2) }, { sessionId: ID(3) }]);
    expect(screen.getByText('1 session bị gián đoạn khi thoát app')).toBeTruthy();
  });

  it('một session lỗi → dòng riêng có mã lỗi, session khác vẫn chạy; bấm lại chỉ gửi session còn lại', async () => {
    const engine = engineWithNodes([interrupted(1, 'Sửa login'), interrupted(2, 'Viết test')]);
    let broken = true;
    engine.handle('session.resume', ({ sessionId }) => {
      if (sessionId === ID(1) && broken) throw new ApiFailure(apiError('conflict', 'head moved', { reason: 'head_moved' }));
      return { session: detail(sessionId, { state: 'queued', stateReason: null }) };
    });
    await withProbe(async () => {
      await renderShellApp('vi', { engine });
      await userEvent.click(await screen.findByRole('button', { name: 'Chạy tiếp tất cả' }));
      const failures = await screen.findByRole('alert');
      expect(failures.textContent).toBe('Sửa login — không chạy tiếp được (conflict)');
      await waitFor(() => expect(screen.getByText('1 session bị gián đoạn khi thoát app')).toBeTruthy());
      await userEvent.click(button('Sửa login'));
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe(ID(1));
      broken = false;
      await userEvent.click(button('Chạy tiếp tất cả'));
      await waitFor(() => expect(screen.queryByText(/bị gián đoạn/)).toBeNull());
      expect(resumed(engine)).toEqual([{ sessionId: ID(1) }, { sessionId: ID(2) }, { sessionId: ID(1) }]);
    });
  });

  it('bấm lặp trước khi vẽ lại → mỗi session một lệnh; nút khoá trong lúc chờ', async () => {
    const engine = engineWithNodes([paused(1, 'Sửa login')]);
    engine.handle('session.resume', () => new Promise(() => undefined));
    await renderShellApp('vi', { engine });
    const b = await screen.findByRole<HTMLButtonElement>('button', { name: 'Tiếp tục tất cả' });
    act(() => {
      b.click();
      b.click();
    });
    await waitFor(() => expect(b.disabled).toBe(true));
    expect(resumed(engine)).toHaveLength(1);
  });

  it('session đã rời trạng thái dừng ở nơi khác (topic sessions) → bỏ khỏi banner, không chạy tiếp lần nữa', async () => {
    const engine = engineWithNodes([paused(1, 'Sửa login'), paused(2, 'Viết test'), paused(3, 'Đổi API')]);
    engine.handle('session.resume', ({ sessionId }) => ({ session: detail(sessionId, { state: 'queued', stateReason: null }) }));
    await renderShellApp('vi', { engine });
    await screen.findByText('3 session tạm dừng khi thoát app');
    act(() => engine.emit('sessions', [...upsert({ ...paused(1, 'Sửa login'), state: 'running', pauseReason: null }), ...upsert({ ...paused(2, 'Viết test'), archived: true })]));
    await screen.findByText('1 session tạm dừng khi thoát app');
    // Đổi tên khi vẫn paused thì còn trong banner.
    act(() => engine.emit('sessions', upsert(paused(3, 'Đổi API v2'))));
    await userEvent.click(button('Tiếp tục tất cả'));
    await waitFor(() => expect(resumed(engine)).toEqual([{ sessionId: ID(3) }]));
  });

  it('đọc đủ trang của từng thư mục và cả chat; chat hỏi lý do qua session.get; bỏ session lưu trữ', async () => {
    const engine = createFakeEngine();
    const project = { project: { id: ID(9), name: 'web-shop', path: 'D:/w' }, health: { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false } };
    // Thư mục project có 3 trang; "Xem thêm" chỉ trả đúng thư mục đó.
    engine.handle('session.tree', ({ projectId, cursor }) => {
      if (cursor === undefined) return { chats: 1, loose: { roots: [paused(1, 'Trang 1')], nextCursor: null }, projects: [{ ...project, roots: [], nextCursor: 'c1' }] };
      expect(projectId).toBe(ID(9));
      return { chats: 1, loose: { roots: [], nextCursor: null }, projects: [{ ...project, roots: cursor === 'c1' ? [] : [paused(2, 'Trang 3')], nextCursor: cursor === 'c1' ? 'c2' : null }] };
    });
    const chat = (n: number, state: SessionState, archived = false) => ({ id: ID(n), title: 'Chat', projectId: null, projectName: null, state, waitingFor: null, firstMessage: '', archived, updatedAt: 1 });
    engine.handle('chat.list', ({ cursor }) => (cursor === undefined ? { items: [chat(3, 'succeeded'), chat(4, 'failed', true)], nextCursor: 'c2' } : { items: [chat(5, 'paused'), chat(6, 'failed'), chat(7, 'paused')], nextCursor: null }));
    engine.handle('session.get', ({ sessionId }) => detail(sessionId, sessionId === ID(6) ? {} : { state: 'paused', stateReason: null, pauseReason: sessionId === ID(5) ? 'app_quit' : 'user' }));
    expect((await findStoppedSessions(engine)).map((s) => [s.id, s.kind])).toEqual([
      [ID(1), 'paused'],
      [ID(2), 'paused'],
      [ID(5), 'paused'],
      [ID(6), 'interrupted'],
    ]);
    expect(engine.calls.filter((c) => c.name === 'session.get')).toHaveLength(3);
  });

  it('JA: nhãn hai nút và dòng lỗi', async () => {
    const engine = engineWithNodes([interrupted(1, 'Sửa login'), paused(2, 'Viết test')]);
    engine.handle('session.resume', () => {
      throw new ApiFailure(apiError('conflict', 'x'));
    });
    await renderShellApp('ja', { engine });
    await screen.findByText('アプリ終了時に 1 件のセッションを一時停止しました');
    await userEvent.click(button('すべて再開'));
    expect((await screen.findByRole('alert')).textContent).toBe('Viết test — 再開できませんでした（conflict）');
    expect(button('すべて続きから実行').disabled).toBe(false);
  });
});
