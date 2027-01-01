// Dựng App với engine giả cho test khung (C1).
import { render, screen } from '@testing-library/react';
import { App, type AppProps } from '../../src/app/App.tsx';
import { createFakeEngine, type FakeEngine } from '../../src/dev/fake-engine.ts';
import { createQueryClient } from '../../src/engine/query-client.ts';
import { createI18n } from '../../src/i18n/i18n.ts';

/** Tải sẵn ô soạn: lần tải đầu trên máy chậm có thể lâu hơn thời gian chờ của ca test đầu tiên. Dùng `beforeAll(preloadEditor, 20_000)`. */
export const preloadEditor = async (): Promise<void> => {
  await import('../../src/components/editor/CodeEditor.tsx');
};

/** jsdom thiếu vài API mà Radix (tooltip / popper) dùng. */
export function installDomStubs(): void {
  const g = globalThis as Record<string, unknown>;
  if (!g.ResizeObserver) {
    g.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.hasPointerCapture ??= () => false;
  // Mặc định cửa sổ rộng (jsdom 1024 px sẽ là bố cục lớp phủ, F16 R15).
  setWindowWidth(1280, false);
}

/** Đổi độ rộng cửa sổ (F16 R15) và phát `resize`. */
export function setWindowWidth(width: number, notify = true): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  if (notify) window.dispatchEvent(new Event('resize'));
}

/** Dựng App rồi chờ khung hiện (bố cục khôi phục từ `settings.get` là bất đồng bộ — T-16-09). */
export async function renderShellApp(lng: 'vi' | 'ja' = 'vi', opts: { engine?: FakeEngine } & Partial<Omit<AppProps, 'engine' | 'i18n' | 'queryClient'>> = {}) {
  const { engine = createFakeEngine(), ...rest } = opts;
  const i18n = createI18n(lng);
  const utils = render(<App engine={engine} i18n={i18n} queryClient={createQueryClient()} {...rest} />);
  // Lần dựng đầu của một file, lúc máy tải nặng, có khi quá một giây.
  await screen.findByRole('navigation', undefined, { timeout: 5000 });
  return { ...utils, i18n, engine };
}
