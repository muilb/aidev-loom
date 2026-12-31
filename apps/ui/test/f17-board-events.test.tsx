// @vitest-environment jsdom
// Nghe topic `board` (F17 R24; T-17-18): chỉ đọc lại bảng của project vừa đổi; trạng thái mới không bị lần đọc cũ ghi đè.
import type { ApiInput, BoardStatus } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { fakeBoardStatus } from '../src/screens/board/fake-data.ts';
import { useBoard, useBoardEvents, useBoardStatus } from '../src/screens/board/useBoard.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';

afterEach(() => (vi.useRealTimers(), cleanup()));
const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;

function setup() {
  const engine = createFakeEngine({});
  const answers: ((s: BoardStatus) => void)[] = [];
  engine.handle('board.status', () => new Promise<BoardStatus>((resolve) => answers.push(resolve)));
  engine.handle('board.get', () => ({ board: null, local: [], syncedAt: null }));
  const qc = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EngineProvider transport={engine}>{children}</EngineProvider>
    </QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => (useBoardEvents(), { status: useBoardStatus(), boards: [useBoard(WEB, true), useBoard(API, true)] }), { wrapper });
  const reads = (id: string) => engine.calls.filter((c) => c.name === 'board.get' && (c.input as ApiInput<'board.get'>).projectId === id).length;
  const opened = (id: string) => engine.calls.filter((c) => c.name === 'board.get' && (c.input as ApiInput<'board.get'>).projectId === id).map((c) => (c.input as ApiInput<'board.get'>).opened);
  return { engine, answers, result, unmount, reads, opened, wrapper };
}

it('bảng của một project đổi → chỉ đọc lại bảng đó', async () => {
  const { engine, reads, opened } = setup();
  await waitFor(() => expect([reads(WEB), reads(API)]).toEqual([1, 1]));
  act(() => engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }]));
  await waitFor(() => expect(reads(WEB)).toBe(2));
  expect(reads(API)).toBe(1);
  expect(opened(WEB)).toEqual([true, false]);
});

it('R24: mở lại bảng còn bản cũ → vẫn đọc lại và báo là vừa mở', async () => {
  const { unmount, opened, wrapper } = setup();
  await waitFor(() => expect(opened(WEB)).toEqual([true]));
  unmount();
  renderHook(() => useBoard(WEB, true), { wrapper });
  await waitFor(() => expect(opened(WEB)).toEqual([true, true]));
});

it('trạng thái đổi trong lúc đang đọc → giữ bản mới, và đọc lại mọi bảng', async () => {
  const { engine, answers, result, reads } = setup();
  await waitFor(() => expect(answers).toHaveLength(1));
  act(() => engine.emit('board', [{ type: 'status', status: fakeBoardStatus({ connection: 'offline' }) }]));
  await act(async () => answers[0]?.(fakeBoardStatus({ connection: 'online' })));
  await waitFor(() => expect([reads(WEB), reads(API)]).toEqual([2, 2]));
  expect(result.current.status.data?.connection).toBe('offline');
});

/** `board.get` chỉ trả khi test cho phép; `syncedAt` là số thứ tự của lần đọc. `screens`: số màn cùng nghe topic. */
function slow(screens = 1) {
  const engine = createFakeEngine({});
  const finish: (() => void)[] = [];
  engine.handle('board.get', () => {
    const at = finish.length + 1;
    return new Promise((resolve) => finish.push(() => resolve({ board: null, local: [], syncedAt: at })));
  });
  const qc = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EngineProvider transport={engine}>{children}</EngineProvider>
    </QueryClientProvider>
  );
  const useScreens = () => {
    for (let i = 0; i < screens; i++) useBoardEvents();
  };
  const { result } = renderHook(() => (useScreens(), useBoard(WEB, true).data), { wrapper });
  const status = () => act(() => engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }, { type: 'status', status: fakeBoardStatus({}) }]));
  return { finish, shown: () => result.current?.syncedAt, status };
}

it('R24: tin tới dày hơn thời gian đọc bảng → lần đọc đang chạy vẫn hiện ra, rồi đọc thêm đúng một lần', async () => {
  const { finish, shown, status } = slow();
  await waitFor(() => expect(finish).toHaveLength(1));
  await act(async () => finish[0]?.());
  await waitFor(() => expect(shown()).toBe(1));

  status();
  await waitFor(() => expect(finish).toHaveLength(2));
  for (let i = 0; i < 5; i++) status();
  expect(finish).toHaveLength(2);
  await act(async () => finish[1]?.());
  await waitFor(() => expect(shown()).toBe(2));

  await waitFor(() => expect(finish).toHaveLength(3));
  await act(async () => finish[2]?.());
  await waitFor(() => expect(shown()).toBe(3));
  expect(finish).toHaveLength(3);
});

it('R24: máy đọc bảng rất chậm (20 giây một lần), tin tới đều → màn vẫn có bản mới', async () => {
  const { finish, shown, status } = slow();
  await waitFor(() => expect(finish).toHaveLength(1));
  await act(async () => finish[0]?.());
  await waitFor(() => expect(shown()).toBe(1));

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const versions = new Set<unknown>();
  // Mỗi lần đọc mất 20 giây, cứ 5 giây có một tin, trong 2 phút.
  const started = [0];
  for (let at = 0; at < 120; at += 5) {
    status();
    for (let i = started.length; i < finish.length; i++) started.push(at);
    await act(async () => started.forEach((from, i) => i > 0 && at - from >= 20 && finish[i]?.()));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    versions.add(shown());
  }
  expect(versions.size).toBeGreaterThanOrEqual(5);
});

it('tin tới trong lần đọc đầu tiên → đọc lại, không bỏ sót', async () => {
  const { finish, shown, status } = slow();
  await waitFor(() => expect(finish).toHaveLength(1));
  status();
  await act(async () => finish[0]?.());
  await waitFor(() => expect(finish).toHaveLength(2));
  await act(async () => finish[1]?.());
  await waitFor(() => expect(shown()).toBe(2));
});

it('nhiều màn cùng nghe, một đợt có nhiều tin → chỉ đọc lại một lần', async () => {
  const { finish, shown, status } = slow(3);
  await waitFor(() => expect(finish).toHaveLength(1));
  await act(async () => finish[0]?.());
  await waitFor(() => expect(shown()).toBe(1));
  status();
  await waitFor(() => expect(finish).toHaveLength(2));
  await act(async () => finish[1]?.());
  await waitFor(() => expect(shown()).toBe(2));
  expect(finish).toHaveLength(2);
});

it('chỉ lý do chờ đổi → không đọc lại bảng; trạng thái nối hoặc số thẻ đang giữ đổi thì đọc lại', async () => {
  const { engine, reads } = setup();
  await waitFor(() => expect(reads(WEB)).toBe(1));
  const status = (patch: Partial<BoardStatus>) => act(async () => engine.emit('board', [{ type: 'status', status: fakeBoardStatus(patch) }]));
  await status({ connection: 'online', held: 0 });
  await waitFor(() => expect(reads(WEB)).toBe(2));
  await status({ connection: 'online', held: 0, waiting: [{ reason: 'paused' }], unsent: 2 });
  expect(reads(WEB)).toBe(2);
  await status({ connection: 'online', held: 1 });
  await waitFor(() => expect(reads(WEB)).toBe(3));
  await status({ connection: 'offline', held: 1 });
  await waitFor(() => expect(reads(WEB)).toBe(4));
});

it('rời màn → thôi nghe', async () => {
  const { engine, reads, unmount } = setup();
  await waitFor(() => expect(reads(WEB)).toBe(1));
  unmount();
  engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }]);
  await Promise.resolve();
  expect(reads(WEB)).toBe(1);
});
