// @vitest-environment jsdom
// Dòng cuối cao lên sau khi hiện (T-17-87, T-17-90): đang ở cuối thì cuộn theo; người dùng tự mở dòng ra hay đã cuộn lên thì không.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import type { TranscriptRow } from './model.ts';
import { TranscriptView } from './TranscriptView.tsx';

const observers: { cb: ResizeObserverCallback; els: Set<Element> }[] = [];
beforeEach(() => {
  observers.length = 0;
  const Fake = class {
    readonly me: { cb: ResizeObserverCallback; els: Set<Element> };
    constructor(cb: ResizeObserverCallback) { observers.push((this.me = { cb, els: new Set() })); }
    observe(el: Element) { this.me.els.add(el); }
    unobserve(el: Element) { this.me.els.delete(el); }
    disconnect() { this.me.els.clear(); }
  };
  vi.stubGlobal('ResizeObserver', Fake);
  // TanStack Virtual lấy ResizeObserver từ cửa sổ của phần tử; ở jsdom đó không phải `globalThis`.
  Object.assign(document.defaultView as object, { ResizeObserver: Fake });
  installFakeLayout(400, 600, 40);
});
afterEach(() => (cleanup(), vi.unstubAllGlobals(), vi.restoreAllMocks()));

const ROWS = [1, 2, 3].map((n) => ({ kind: 'text', key: `k${n}`, text: `dòng ${n}`, stepRunId: 's', turn: 1, ts: 1 })) as unknown as TranscriptRow[];
const scrollTo = vi.fn();
/** Mọi dòng cao lên, như khi phần vẽ nạp sau đã xong. */
const grow = (px: number) => act(() => {
  installFakeLayout(400, 600, px);
  HTMLElement.prototype.scrollTo = scrollTo; // installFakeLayout đặt lại hàm này
  for (const o of observers) o.cb([...o.els].map((target) => ({ target }) as ResizeObserverEntry), {} as ResizeObserver);
});
function setup() {
  renderWithEngine(<TranscriptView rows={ROWS} hasOlder={false} loadingOlder={false} onLoadOlder={() => {}} label="Hội thoại" />);
  grow(41);
  scrollTo.mockClear();
  return screen.getByRole('region', { name: 'Hội thoại' });
}

it('đang ở cuối → cuộn theo dòng cao lên', () => {
  setup();
  grow(500);
  expect(scrollTo).toHaveBeenCalled();
});

it.each(['bấm', 'gõ phím'])('người dùng %s trong hội thoại rồi dòng mới cao lên → giữ chỗ đang xem', (how) => {
  const region = setup();
  if (how === 'bấm') fireEvent.pointerDown(region);
  else fireEvent.keyDown(region, { key: 'Enter' });
  grow(500);
  expect(scrollTo).not.toHaveBeenCalled();
});

it('đã cuộn lên → không kéo xuống', () => {
  const region = setup();
  Object.defineProperty(region, 'scrollHeight', { configurable: true, value: 5_000 });
  region.scrollTop = 0;
  act(() => region.dispatchEvent(new Event('scroll')));
  grow(500);
  expect(scrollTo).not.toHaveBeenCalled();
});
