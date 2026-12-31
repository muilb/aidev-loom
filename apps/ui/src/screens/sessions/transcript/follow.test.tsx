// @vitest-environment jsdom
// Dòng cuối cao lên sau khi hiện (T-17-87, T-17-90): đang ở cuối thì cuộn theo; người dùng tự mở, gập một chỗ hay đã cuộn lên thì không.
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

const text = (n: number): TranscriptRow => ({ kind: 'text', key: `k${n}`, text: `dòng ${n}` });
const TOOL: TranscriptRow = { kind: 'tool', key: 'k3', callId: 'c', name: 'Read', target: 'a.ts', input: { path: 'a.ts' }, status: 'ok', resultSummary: 'xong', blocked: null };
const ROWS = [text(1), text(2), TOOL];
const scrollTo = vi.fn();
/** Mọi dòng cao lên, như khi phần vẽ nạp sau đã xong. */
const grow = (px: number) => act(() => {
  installFakeLayout(400, 600, px);
  HTMLElement.prototype.scrollTo = scrollTo; // installFakeLayout đặt lại hàm này
  for (const o of observers) o.cb([...o.els].map((target) => ({ target }) as ResizeObserverEntry), {} as ResizeObserver);
});
function setup() {
  const ui = (rows: TranscriptRow[]) => <TranscriptView rows={rows} hasOlder={false} loadingOlder={false} onLoadOlder={() => {}} label="Hội thoại" />;
  const view = renderWithEngine(ui(ROWS));
  grow(41);
  scrollTo.mockClear();
  return { region: screen.getByRole('region', { name: 'Hội thoại' }), show: (rows: TranscriptRow[]) => view.rerender(ui(rows)) };
}

it('đang ở cuối → cuộn theo dòng cao lên', () => {
  setup();
  grow(500);
  expect(scrollTo).toHaveBeenCalled();
});

it('người dùng mở một dòng → giữ chỗ đang xem; có dòng mới thì lại cuộn theo', () => {
  const { show } = setup();
  fireEvent.click(screen.getByRole('button', { name: /Read/ }));
  grow(500);
  expect(scrollTo).not.toHaveBeenCalled();
  show([...ROWS, text(4)]);
  expect(scrollTo).toHaveBeenCalled();
  scrollTo.mockClear();
  grow(700);
  expect(scrollTo).toHaveBeenCalled();
});

it.each([
  ['chọn chữ', (region: HTMLElement) => [fireEvent.pointerDown(region), fireEvent.pointerUp(region), fireEvent.click(screen.getByText('dòng 1'))]],
  ['gõ phím', (region: HTMLElement) => [fireEvent.keyDown(region, { key: 'c', ctrlKey: true })]],
])('người dùng %s trong hội thoại → vẫn cuộn theo', (_how, use) => {
  const { region } = setup();
  use(region);
  grow(500);
  expect(scrollTo).toHaveBeenCalled();
});

it('đã cuộn lên → không kéo xuống', () => {
  const { region } = setup();
  Object.defineProperty(region, 'scrollHeight', { configurable: true, value: 5_000 });
  region.scrollTop = 0;
  act(() => region.dispatchEvent(new Event('scroll')));
  grow(500);
  expect(scrollTo).not.toHaveBeenCalled();
});
