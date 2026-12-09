// CHỈ có trong bản đóng gói E2E (`__AIDEV_E2E__`, README Phase 1 §8 Q6): móc để Playwright
// (`electronApp.evaluate`) hỏi main về engine. Bản phát hành không chứa file này (test bundle-release kiểm).
import type { EngineConnection, EngineInfo } from './engine.ts';

export const E2E_GLOBAL = '__aidevE2E';

export interface E2eHooks {
  aidevHome: string;
  engineReady(): Promise<EngineInfo>;
  pingEngine(): Promise<{ pong: true; ms: number }>;
}

export function installE2eHooks(engine: EngineConnection, aidevHome: string): void {
  const hooks: E2eHooks = {
    aidevHome,
    engineReady: () => engine.ready,
    pingEngine: async () => ({ pong: true, ms: await engine.ping() }),
  };
  (globalThis as Record<string, unknown>)[E2E_GLOBAL] = hooks;
}
