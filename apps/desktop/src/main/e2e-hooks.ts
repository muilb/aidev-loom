// CHỈ có trong bản đóng gói E2E (`__AIDEV_E2E__`, README Phase 1 §8 Q6): móc để Playwright
// (`electronApp.evaluate`) hỏi main về engine và bridge. Bản phát hành không chứa file này (test bundle-release kiểm).
import type { HubStats, SubscriptionHub } from './bridge.ts';
import type { EngineLink, EngineReady, EngineState } from './engine-link.ts';
import type { ShellControls } from './shell-controls.ts';

export const E2E_GLOBAL = '__aidevE2E';

export interface E2eHooks {
  aidevHome: string;
  engineReady(): Promise<EngineReady>;
  engineState(): EngineState;
  /** NFR-03: số topic trên kết nối engine và số cặp (cửa sổ, topic). */
  hubStats(): HubStats;
  /**
   * T-16-10: giả lập push `slots` (số session đang chạy / chờ) khi Phase 1 chưa có session chạy thật trong E2E.
   * Đi đúng đường của push engine (lifecycle.onSlots).
   */
  simulateSlots(running: number, queued: number): void;
  trayVisible(): boolean;
  /** Bấm icon khay (R21). */
  trayClick(): void;
  /** Menu khay › Thoát (R18). */
  trayQuit(): Promise<void>;
}

export function installE2eHooks(engine: EngineLink, hub: SubscriptionHub, aidevHome: string, controls: ShellControls): void {
  const hooks: E2eHooks = {
    aidevHome,
    engineReady: () => engine.ready,
    engineState: () => engine.state(),
    hubStats: () => hub.stats(),
    simulateSlots: (running, queued) =>
      controls.lifecycle.onSlots([{ type: 'slots', running, queued, maxParallel: 4, providers: [] }]),
    trayVisible: () => controls.tray() !== null,
    trayClick: () => void controls.tray()?.emit('click'),
    trayQuit: () => controls.lifecycle.requestQuit(),
  };
  (globalThis as Record<string, unknown>)[E2E_GLOBAL] = hooks;
}
