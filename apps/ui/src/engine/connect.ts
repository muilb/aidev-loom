// Chọn transport lúc khởi động: bridge preload của desktop (`window.aidev`, T-16-02) nếu có; không có thì chỉ
// bản dev (`vite dev`) dùng engine giả. Bản build không chứa engine giả (nhánh `import.meta.env.DEV` bị loại bỏ).
import type { EngineTransport } from './transport.ts';

export class EngineUnavailableError extends Error {
  constructor() {
    super('window.aidev bridge is missing');
    this.name = 'EngineUnavailableError';
  }
}

export async function connectEngine(win: Pick<Window, 'aidev'> = window): Promise<EngineTransport> {
  if (win.aidev) {
    const real = win.aidev;
    const log: { name: string; t0: number; t1: number }[] = [];
    (window as unknown as { __calls: unknown }).__calls = log;
    return { ...real, call: ((name: never, input: never) => {
      const e = { name: String(name), t0: performance.now(), t1: -1 };
      log.push(e);
      return real.call(name, input).finally(() => { e.t1 = performance.now(); });
    }) as typeof real.call };
  }
  if (import.meta.env.DEV) {
    const { createDevEngine } = await import('../dev/fake-engine.ts');
    return createDevEngine();
  }
  throw new EngineUnavailableError();
}
