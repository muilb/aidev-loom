// CHỈ có trong bản đóng gói E2E (`__AIDEV_E2E__`, README Phase 1 §8 Q6): móc để Playwright
// (`electronApp.evaluate`) hỏi main về engine và bridge. Bản phát hành không chứa file này (test bundle-release kiểm).
import type { Cipher } from './audit-keys.ts';
import type { BridgeOptions, HubStats, SubscriptionHub } from './bridge.ts';
import type { EngineLink, EngineReady, EngineState } from './engine-link.ts';
import type { OsNotice } from './os-notify.ts';
import type { OverlayState } from './overlay.ts';
import type { ShellControls } from './shell-controls.ts';
import type { ShellOpener } from './shell-open.ts';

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
  /** Trả thời điểm giả lập (ms epoch, đồng hồ của main) để đo nhịp cập nhật khay. */
  simulateSlots(running: number, queued: number): number;
  /** Số push `slots` thật đã tới main; giả lập sau push đầu để push đầu (running 0) không ghi đè. */
  slotsPushes(): number;
  /** T-16-25: số bước còn chờ khi đang "Dừng ở ranh giới bước rồi thoát"; `null` = không chờ. */
  quitWaitingSteps(): number | null;
  trayVisible(): boolean;
  /** Tooltip = dòng đầu menu khay (R17) và lúc vẽ; `null` khi không có khay. */
  trayStatus(): { text: string; at: number } | null;
  /** T-16-21: giả lập số việc Cần bạn, đi đúng đường của push `approvals`. */
  simulateApprovals(pending: number): number;
  /** Overlay đang đặt trên icon taskbar (R6); `null` = không có. */
  overlay(): OverlayState | null;
  /** Bấm icon khay (R21). */
  trayClick(): void;
  /** Menu khay › Thoát (R18). */
  trayQuit(): Promise<void>;
  /** T-01-12: URL / thư mục mà main đã định mở (bản E2E không mở thật). */
  shellOpened(): ShellOpened[];
  /** AC-12-36: mọi tin main trả lời lệnh của giao diện (`ipcMain.handle`), mỗi tin một dòng `<kênh> <JSON>`. */
  replies(): string[];
  /** T-16-33 (F09 R1): thông báo OS main đã định gửi, theo thứ tự (bản E2E ghi lại, không gửi thật). */
  notices(): OsNotice[];
  /** Bấm thông báo của một approval (R11): cửa sổ chính lên trước, mở session + thẻ. `false` = không có thông báo đó. */
  clickNotice(approvalId: string): boolean;
}

export interface ShellOpened {
  kind: 'url' | 'folder';
  target: string;
}

const shellOpened: ShellOpened[] = [];

/** Thay `electron.shell` ở bản E2E: ghi lại, không bao giờ mở trình duyệt hay Explorer. */
export const e2eShellOpener: ShellOpener = {
  openExternal: async (url) => void shellOpened.push({ kind: 'url', target: url }),
  openPath: async (dir) => (shellOpened.push({ kind: 'folder', target: dir }), ''),
};

const replies: string[] = [];

/** Dữ liệu nhị phân ghi dạng hex: JSON mặc định viết nó thành dãy số, phép quét khoá theo chữ sẽ bỏ sót. */
function withHex(this: Record<string, unknown>, key: string, value: unknown): unknown {
  const raw = this[key];
  return raw instanceof Uint8Array ? Buffer.from(raw).toString('hex') : value;
}

/** AC-12-36: `AIDEV_E2E_RECORD_REPLIES=1` → ghi lại mọi tin trả lời trước khi gửi, không đổi gì trong tin. Chỉ bản E2E đọc biến này. */
export function e2eIpcMain(real: BridgeOptions['ipcMain'], env: NodeJS.ProcessEnv): BridgeOptions['ipcMain'] {
  if (env['AIDEV_E2E_RECORD_REPLIES'] !== '1') return real;
  return {
    on: real.on.bind(real),
    handle: (channel, listener) =>
      real.handle(channel, async (e, ...args) => {
        const reply: unknown = await listener(e, ...args);
        replies.push(`${channel} ${JSON.stringify({ reply }, withHex)}`);
        return reply;
      }),
  };
}

/**
 * Giả lập máy không có safeStorage (AC-13-09): `AIDEV_E2E_NO_SAFE_STORAGE=1` → `isAsyncEncryptionAvailable()` false.
 * Chỉ bản E2E đọc biến này.
 */
export function e2eCipher(real: Cipher, env: NodeJS.ProcessEnv): Cipher {
  if (env['AIDEV_E2E_NO_SAFE_STORAGE'] !== '1') return real;
  return {
    isAsyncEncryptionAvailable: async () => false,
    encryptStringAsync: () => Promise.reject(new Error('safeStorage tắt (E2E)')),
    decryptStringAsync: () => Promise.reject(new Error('safeStorage tắt (E2E)')),
  };
}

/**
 * Khoá thử nghiệm đã biết cho AC-12-36 (`AIDEV_AUDIT_KEY_HEX`, chỉ test): vật liệu của khoá ĐẦU TIÊN khi tạo keyring.
 * Khoá vẫn được mã hoá bằng safeStorage như thường. Xoá biến khỏi env của main ngay sau khi đọc.
 */
export function e2eFirstKey(env: NodeJS.ProcessEnv): Buffer | undefined {
  const hex = env['AIDEV_AUDIT_KEY_HEX'];
  delete env['AIDEV_AUDIT_KEY_HEX'];
  return hex && /^[0-9a-fA-F]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : undefined;
}

export function installE2eHooks(engine: EngineLink, hub: SubscriptionHub, aidevHome: string, controls: ShellControls): void {
  const hooks: E2eHooks = {
    aidevHome,
    engineReady: () => engine.ready,
    engineState: () => engine.state(),
    hubStats: () => hub.stats(),
    simulateSlots: (running, queued) => (controls.simulateSlots(running, queued), Date.now()),
    slotsPushes: () => controls.slotsPushes(),
    quitWaitingSteps: () => controls.lifecycle.waitingSteps(),
    trayVisible: () => controls.tray() !== null,
    trayStatus: () => controls.trayStatus(),
    simulateApprovals: (pending) => (controls.simulateApprovals(pending), Date.now()),
    overlay: () => controls.overlay(),
    trayClick: () => void controls.tray()?.emit('click'),
    trayQuit: () => controls.lifecycle.requestQuit(),
    shellOpened: () => [...shellOpened],
    replies: () => [...replies],
    notices: () => controls.notices(),
    clickNotice: (approvalId) => controls.clickNotice(approvalId),
  };
  (globalThis as Record<string, unknown>)[E2E_GLOBAL] = hooks;
}
