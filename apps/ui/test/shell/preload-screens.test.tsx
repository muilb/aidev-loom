// @vitest-environment jsdom
// Tải sẵn mã các trang sau khi app hiện xong (T-16-63).
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { type ComponentType, Suspense, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { preloadable } from '../../src/screens/preloadable.tsx';
import { SCREENS } from '../../src/screens/registry.ts';
import { usePreloadScreens } from '../../src/shell/usePreloadScreens.ts';

afterEach(() => (cleanup(), vi.restoreAllMocks(), vi.unstubAllGlobals()));

function Counter() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>bấm {n}</button>;
}
const show = (Page: ComponentType) => render(<Suspense fallback={<p>đang tải</p>}><Page /></Suspense>);

describe('trang tải sẵn được', () => {
  it('đã tải thì vẽ thẳng, không qua chữ "đang tải"; chưa tải thì vẫn có chữ đó', async () => {
    const load = vi.fn(async () => ({ default: Counter }));
    const page = preloadable(load);
    await Promise.all([page.preload(), page.preload()]);
    show(page.component);
    expect(screen.queryByText('đang tải')).toBeNull();
    expect(screen.getByText('bấm 0')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
    cleanup();
    show(preloadable(load).component);
    expect(screen.getByText('đang tải')).toBeTruthy();
    await screen.findByText('bấm 0');
  });

  it('trang đang mở thì không dựng lại khi việc tải sẵn tới lượt nó', async () => {
    const page = preloadable(async () => ({ default: Counter }));
    const view = show(page.component);
    fireEvent.click(await screen.findByText('bấm 0'));
    await act(async () => void (await page.preload()));
    view.rerender(<Suspense fallback={<p>đang tải</p>}><page.component /></Suspense>);
    expect(screen.getByText('bấm 1')).toBeTruthy();
  });

  it('tải lỗi thì lần sau tải lại; phần nạp lười nằm trong trang được tải tiếp', async () => {
    const inner = vi.fn(async () => {});
    const load = vi.fn().mockRejectedValueOnce(new Error('hỏng')).mockResolvedValue({ default: Counter, preload: inner });
    const page = preloadable(load);
    await expect(page.preload()).rejects.toThrow('hỏng');
    await page.preload();
    expect([load.mock.calls.length, inner.mock.calls.length]).toEqual([2, 1]);
  });
});

describe('thứ tự tải sẵn', () => {
  /** Mỗi trang một `preload` giả; `idle()` cho qua một lần rảnh. */
  function setup() {
    const loaded: string[] = [];
    const waiting: (() => void)[] = [];
    vi.stubGlobal('requestIdleCallback', (done: () => void) => waiting.push(done));
    for (const s of SCREENS) vi.spyOn(s, 'preload').mockImplementation(async () => (loaded.push(s.id), s.id === 'workflows' ? Promise.reject(new Error('hỏng')) : undefined));
    const idle = () => act(async () => waiting.shift()?.());
    return { loaded, idle, view: renderHook(() => usePreloadScreens('board')) };
  }

  it('trang đang mở trước, rồi từng trang một mỗi lần máy rảnh; một trang lỗi không chặn trang sau', async () => {
    const { loaded, idle } = setup();
    await act(async () => {});
    expect(loaded).toEqual(['board']);
    await idle();
    expect(loaded).toEqual(['board', 'sessions']);
    for (let i = 0; i < SCREENS.length; i++) await idle();
    expect(loaded).toEqual(['board', ...SCREENS.map((s) => s.id).filter((id) => id !== 'board')]);
  });

  it('đóng cửa sổ thì thôi tải', async () => {
    const { loaded, idle, view } = setup();
    await act(async () => {});
    view.unmount();
    await idle();
    expect(loaded).toEqual(['board']);
  });
});
