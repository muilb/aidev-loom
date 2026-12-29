// @vitest-environment jsdom
// Nghe topic `board` (F17 R24; T-17-18): chỉ đọc lại bảng của project vừa đổi; trạng thái mới không bị lần đọc cũ ghi đè.
import type { ApiInput, BoardStatus } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { fakeBoardStatus } from '../src/screens/board/fake-data.ts';
import { useBoard, useBoardEvents, useBoardStatus } from '../src/screens/board/useBoard.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';

afterEach(cleanup);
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

it('rời màn → thôi nghe', async () => {
  const { engine, reads, unmount } = setup();
  await waitFor(() => expect(reads(WEB)).toBe(1));
  unmount();
  engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }]);
  await Promise.resolve();
  expect(reads(WEB)).toBe(1);
});
