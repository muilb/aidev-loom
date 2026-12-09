// CHỈ có trong bản đóng gói E2E (`__AIDEV_E2E__`, README Phase 1 §8 Q6): móc để Playwright
// (`electronApp.evaluate`) hỏi main về engine và bridge. Bản phát hành không chứa file này (test bundle-release kiểm).
import type { HubStats, SubscriptionHub } from './bridge.ts';
import type { EngineLink, EngineReady, EngineState } from './engine-link.ts';

export const E2E_GLOBAL = '__aidevE2E';

export interface E2eHooks {
  aidevHome: string;
  engineReady(): Promise<EngineReady>;
  engineState(): EngineState;
  /** NFR-03: số topic trên kết nối engine và số cặp (cửa sổ, topic). */
  hubStats(): HubStats;
}

export function installE2eHooks(engine: EngineLink, hub: SubscriptionHub, aidevHome: string): void {
  const hooks: E2eHooks = {
    aidevHome,
    engineReady: () => engine.ready,
    engineState: () => engine.state(),
    hubStats: () => hub.stats(),
  };
  (globalThis as Record<string, unknown>)[E2E_GLOBAL] = hooks;
}
