// Dựng component màn Sessions trong test (jsdom): engine giả + i18n + TanStack Query.
// jsdom không có layout: đặt kích thước giả cho vùng cuộn để TanStack Virtual dựng được dòng.
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createFakeEngine, type FakeEngine } from '../../dev/fake-engine.ts';
import { NewSessionDialogProvider } from '../../dialogs/new-session/index.ts';
import { EngineProvider } from '../../engine/EngineProvider.tsx';
import { createQueryClient } from '../../engine/query-client.ts';
import { createI18n, type Language } from '../../i18n/i18n.ts';

/** Vùng cuộn (có `role` log / tree / list) cao `height` px; mọi phần tử khác (dòng) cao `rowHeight` px. */
export function installFakeLayout(height = 800, width = 600, rowHeight = 40): void {
  const proto = HTMLElement.prototype;
  const h = (el: HTMLElement) => (el.matches('[role="log"], [role="tree"], [role="list"], .vscroll') ? height : rowHeight);
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return h(this); } });
  Object.defineProperty(proto, 'offsetWidth', { configurable: true, get: () => width });
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get(this: HTMLElement) { return h(this); } });
  proto.getBoundingClientRect = function (this: HTMLElement) {
    const hh = h(this);
    return { x: 0, y: 0, top: 0, left: 0, bottom: hh, right: width, width, height: hh, toJSON: () => ({}) } as DOMRect;
  };
  if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  proto.scrollTo = function () {};
}

/** Hàng của event `id` trong tab Sự kiện: tìm theo id nên test không phụ thuộc thứ tự bảng. Chưa có hàng → ném lỗi. */
export function eventRow(id: number): HTMLElement {
  const row = document.querySelector<HTMLElement>(`table.ev-table > tbody > tr[data-event="${id}"]`);
  if (!row) throw new Error(`không có hàng của event ${id}`);
  return row;
}

export function renderWithEngine(ui: ReactElement, opts: { engine?: FakeEngine; lng?: Language } = {}) {
  const engine = opts.engine ?? createFakeEngine();
  const i18n = createI18n(opts.lng ?? 'vi');
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EngineProvider transport={engine}>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <NewSessionDialogProvider>{children}</NewSessionDialogProvider>
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>
  );
  return Object.assign(render(ui, { wrapper }), { engine, queryClient });
}
