// Dựng App với engine giả cho test khung (C1).
import { render } from '@testing-library/react';
import { App, type AppProps } from '../../src/app/App.tsx';
import { createFakeEngine, type FakeEngine } from '../../src/dev/fake-engine.ts';
import { createQueryClient } from '../../src/engine/query-client.ts';
import { createI18n } from '../../src/i18n/i18n.ts';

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
}

export function renderShellApp(lng: 'vi' | 'ja' = 'vi', opts: { engine?: FakeEngine } & Partial<Omit<AppProps, 'engine' | 'i18n' | 'queryClient'>> = {}) {
  const { engine = createFakeEngine(), ...rest } = opts;
  const i18n = createI18n(lng);
  const utils = render(<App engine={engine} i18n={i18n} queryClient={createQueryClient()} {...rest} />);
  return { ...utils, i18n, engine };
}
