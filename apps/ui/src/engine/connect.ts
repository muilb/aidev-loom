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
  if (win.aidev) return win.aidev;
  if (import.meta.env.DEV) {
    const { createDevEngine } = await import('../dev/fake-engine.ts');
    return createDevEngine();
  }
  throw new EngineUnavailableError();
}
