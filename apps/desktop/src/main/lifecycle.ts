// Đóng cửa sổ chính / thoát app / tắt máy (F16 R17–R19, T-16-10). Logic thuần, không import electron:
// index.ts nối với BrowserWindow, Tray, dialog, Notification.
// - R17: đóng cửa sổ chính khi còn session `running` / `queued` → thu xuống khay (mặc định, `closeAction: 'tray'`),
//   thông báo OS một lần; không còn → thoát. `closeAction: 'quit'` → đi theo R18.
// - R18: còn session chạy → hộp xác nhận 3 nút. Dừng ở ranh giới bước (T-16-25) = `session.pause` cho mọi session, chờ
//   hết bước đang chạy rồi thoát; trong lúc chờ vẫn Thoát ngay được.
//   Thoát ngay = engine `shutdown` (engine dừng cây tiến trình, session đang chạy → `interrupted`).
// - R18, F12 R25 (T-16-48): còn bản nháp chưa lưu → hỏi về bản nháp trước hộp của R18. Khay và tắt máy thì không hỏi.
// - R19: `session-end` của Windows → như Thoát ngay, KHÔNG hỏi.
import type { SlotsTopicEvent } from '@aidev/contracts';
import type { ActiveSession } from './active-sessions.ts';
import type { Log } from './log.ts';

export type CloseAction = 'tray' | 'quit';
export type QuitChoice = 'pause_then_quit' | 'quit_now' | 'cancel';

/** Số session đang chiếm slot / chờ slot, theo push `slots` mới nhất (F16 R7). */
export interface ActiveSessions {
  running: number;
  queued: number;
}

export interface LifecycleDeps {
  /** "Khi đóng cửa sổ" (F12 R13, `settings.general.closeAction`); lỗi → `'tray'` (an toàn: không dừng session). */
  closeAction(): Promise<CloseAction>;
  /** Mọi session `running` / `queued`, kể cả chat (active-sessions.ts). */
  activeSessions(): Promise<ActiveSession[]>;
  /** `session.pause({reason: 'app_quit'})`: `running` → `paused` ở ranh giới bước, `queued` → `paused` ngay. */
  pause(sessionId: string): Promise<void>;
  confirmQuit(active: ActiveSessions, titles: string[]): Promise<QuitChoice>;
  /** Số bản nháp chưa lưu của mọi cửa sổ. */
  drafts(): number;
  /** Hộp "Bỏ thay đổi / Ở lại"; `true` = bỏ. */
  confirmDiscard(count: number): Promise<boolean>;
  /** Hộp "Đang chờ N bước kết thúc…"; `closed` = người dùng ẩn hộp, hoặc hộp đóng vì `signal`. */
  showWaiting(steps: number, signal: AbortSignal): Promise<'quit_now' | 'closed'>;
  /** Ẩn cửa sổ chính, hiện khay; `firstTime` → thông báo OS. */
  hideToTray(active: ActiveSessions): void;
  /** Cho phép đóng mọi cửa sổ rồi `app.quit()` (before-quit dừng engine gọn). */
  quit(): void;
  log: Log;
}

export interface Lifecycle {
  /** Push `slots` (hub nội bộ của main). */
  onSlots(events: readonly SlotsTopicEvent[]): void;
  active(): ActiveSessions;
  /** `close` của cửa sổ chính: trả `true` = để đóng (đang thoát), `false` = đã chặn (preventDefault) và tự xử lý. */
  onMainWindowClose(): boolean;
  /** Menu khay › Thoát, hoặc R17 với `closeAction: 'quit'`. */
  requestQuit(): Promise<void>;
  /** R19: tắt máy / đăng xuất. */
  onSessionEnd(): void;
  /** Đang "Dừng ở ranh giới bước rồi thoát": số bước còn chờ; `null` = không chờ. */
  waitingSteps(): number | null;
  /** Đã bắt đầu thoát (mọi `close` tiếp theo được phép). */
  quitting(): boolean;
  /** `before-quit` từ nguồn khác (vd. OS): từ đây cho đóng mọi cửa sổ. */
  markQuitting(): void;
}

interface PauseFlow {
  /** Tạm dừng, hiện hộp chờ nếu chưa thoát được ngay. */
  start(): Promise<void>;
  /** Push `slots` mới: đọc lại, tạm dừng session mới vào hàng, thoát khi hết. */
  onSlots(): void;
  openBox(): void;
  steps(): number;
  /** App đang thoát: đóng hộp chờ. */
  end(): void;
}

interface PauseFlowHost {
  /** `running` của push `slots` mới nhất. */
  slotsRunning(): number;
  quitting(): boolean;
  quit(reason: 'paused' | 'quit_now'): void;
}

/** "Dừng ở ranh giới bước rồi thoát" (R18): sống từ lúc chọn tới khi app thoát. */
function createPauseFlow(deps: Pick<LifecycleDeps, 'activeSessions' | 'pause' | 'showWaiting' | 'log'>, host: PauseFlowHost): PauseFlow {
  const box = new AbortController();
  let boxOpen = false;
  /** Số session `running` ở lần đọc gần nhất. */
  let running = 0;
  let passing = false;
  let again = false;
  const fail = (what: string, err: unknown): void =>
    deps.log('lifecycle:error', { what, message: err instanceof Error ? err.message : String(err) });
  const steps = (): number => running || host.slotsRunning();

  /**
   * Tạm dừng mọi session đang chạy / đang chờ rồi đọc lại; `true` khi không còn session nào `running`. `queued` trước: bước
   * nào xong trong lúc này sẽ nhả slot, scheduler không được cấp slot đó cho session sắp bị dừng.
   */
  async function pausePass(): Promise<boolean> {
    const list = await deps.activeSessions();
    for (const s of [...list.filter((x) => x.state === 'queued'), ...list.filter((x) => x.state === 'running')]) {
      if (host.quitting()) return false;
      // Lỗi một session (vd. vừa đổi trạng thái) không chặn session khác; lượt sau đọc lại và thử lại.
      await deps.pause(s.id).catch((err: unknown) => fail('pause', err));
    }
    const left = list.length > 0 ? await deps.activeSessions() : list;
    running = left.filter((s) => s.state === 'running').length;
    return running === 0;
  }

  /** Mỗi lúc một lượt; push tới giữa lượt → chạy thêm một lượt. */
  async function pump(): Promise<void> {
    again = true;
    if (passing) return;
    passing = true;
    let idle = false;
    while (again && !host.quitting()) {
      again = false;
      idle = await pausePass().catch((err: unknown) => (fail('list', err), false));
    }
    passing = false;
    // Cần cả `slots`: scheduler có thể vừa cấp slot sau lần đọc; push của lần cấp đó sẽ chạy lại lượt này.
    if (idle && host.slotsRunning() === 0) host.quit('paused');
  }

  function openBox(): void {
    if (boxOpen || host.quitting()) return;
    boxOpen = true;
    void deps
      .showWaiting(steps(), box.signal)
      .then((r) => void (r === 'quit_now' && host.quit('quit_now')))
      .catch((err: unknown) => fail('waiting_box', err))
      .finally(() => (boxOpen = false));
  }

  return {
    start: () => pump().then(openBox),
    onSlots: () => void pump(),
    openBox,
    steps,
    end: () => box.abort(),
  };
}

interface DraftGate {
  /** Bắt đầu một lần thoát mới: lời đồng ý của lần trước không còn tính. */
  reset(): void;
  /** Có bản nháp chưa được đồng ý bỏ. */
  pending(): boolean;
  /** Hỏi nếu cần; `false` = ở lại. */
  pass(): Promise<boolean>;
}

/** Hỏi về bản nháp trước khi thoát (F12 R25). Nhớ số đã đồng ý bỏ, để chỉ hỏi lại khi có thêm. */
function createDraftGate(deps: Pick<LifecycleDeps, 'drafts' | 'confirmDiscard' | 'log'>): DraftGate {
  let agreed = 0;
  const pending = (): boolean => deps.drafts() > agreed;
  return {
    reset: () => void (agreed = 0),
    pending,
    async pass() {
      if (!pending()) return true;
      const count = deps.drafts();
      const discard = await deps.confirmDiscard(count);
      deps.log('lifecycle:drafts', { count, discard });
      if (discard) agreed = count;
      return discard;
    },
  };
}

interface Waiting {
  /** Luồng đang chờ; `null` = không chờ. */
  flow(): PauseFlow | null;
  /** Đã hết chờ, đang hỏi lại về bản nháp. */
  ending(): boolean;
  start(): Promise<void>;
}

/** Giữ luồng "Dừng ở ranh giới bước rồi thoát" từ lúc chọn tới khi thoát, hoặc tới khi "Ở lại" vì bản nháp. */
function createWaiting(deps: LifecycleDeps, gate: DraftGate, host: Omit<PauseFlowHost, 'quit'> & { quit(reason: string): void }): Waiting {
  let current: PauseFlow | null = null;
  let ending = false;

  /** Hết chờ. Trong lúc chờ có thêm bản nháp → hỏi lại; "Ở lại" → thôi thoát, session đã tạm dừng thì vẫn tạm dừng. */
  async function finish(reason: string): Promise<void> {
    if (ending) return;
    if (!gate.pending()) return host.quit(reason);
    ending = true;
    current?.end();
    const discard = await gate.pass().catch(() => false);
    ending = false;
    if (discard) host.quit(reason);
    else current = null;
  }

  return {
    flow: () => current,
    ending: () => ending,
    start() {
      const flow = createPauseFlow(deps, {
        slotsRunning: host.slotsRunning,
        quitting: () => host.quitting() || current !== flow,
        quit: (reason) => void (current === flow && finish(reason)),
      });
      current = flow;
      return flow.start();
    },
  };
}

export function createLifecycle(deps: LifecycleDeps): Lifecycle {
  let active: ActiveSessions = { running: 0, queued: 0 };
  let isQuitting = false;
  let deciding: Promise<void> | null = null;
  let asking: Promise<void> | null = null;
  const gate = createDraftGate(deps);
  const waiting = createWaiting(deps, gate, { slotsRunning: () => active.running, quitting: () => isQuitting, quit: quitNow });
  const busy = (): boolean => active.running + active.queued > 0;

  function quitNow(reason: string): void {
    if (isQuitting) return;
    isQuitting = true;
    waiting.flow()?.end();
    deps.log('lifecycle:quit', { reason, ...active });
    deps.quit();
  }

  async function ask(): Promise<void> {
    const titles = await deps.activeSessions().then((l) => l.map((s) => s.title), () => []);
    const choice = await deps.confirmQuit(active, titles);
    deps.log('lifecycle:confirm', { choice, ...active });
    if (choice === 'quit_now') return quitNow('quit_now');
    if (choice === 'cancel') return;
    await waiting.start();
  }

  async function decideQuit(idleReason: string): Promise<void> {
    gate.reset();
    if (!(await gate.pass()) || isQuitting) return;
    if (!busy()) return quitNow(idleReason);
    await ask();
  }

  async function requestQuit(idleReason = 'idle'): Promise<void> {
    if (isQuitting || waiting.ending()) return;
    // Đang chờ hết bước mà bấm Thoát / ✕ lần nữa → hiện lại hộp chờ (có Thoát ngay), không hỏi lại từ đầu.
    const flow = waiting.flow();
    if (flow) return flow.openBox();
    asking ??= decideQuit(idleReason).finally(() => (asking = null));
    return asking;
  }

  async function decideClose(): Promise<void> {
    if (waiting.flow()) return requestQuit();
    if (!busy()) return requestQuit('window_closed_idle');
    const action = await deps.closeAction().catch(() => 'tray' as const);
    if (action === 'quit') return requestQuit();
    deps.log('lifecycle:tray', { ...active });
    deps.hideToTray(active);
  }

  return {
    onSlots(events) {
      const last = events[events.length - 1];
      if (last) active = { running: last.running, queued: last.queued };
      if (last && !waiting.ending()) waiting.flow()?.onSlots();
    },
    active: () => active,
    onMainWindowClose() {
      if (isQuitting) return true;
      deciding ??= decideClose()
        .catch((err: unknown) => deps.log('lifecycle:error', { message: err instanceof Error ? err.message : String(err) }))
        .finally(() => (deciding = null));
      return false;
    },
    requestQuit: () => requestQuit(),
    onSessionEnd() {
      quitNow('session_end');
    },
    markQuitting() {
      isQuitting = true;
      waiting.flow()?.end();
    },
    waitingSteps: () => (isQuitting ? null : (waiting.flow()?.steps() ?? null)),
    quitting: () => isQuitting,
  };
}

/** Tổ hợp phím của contracts/shortcuts.ts → sendInputEvent. */
export function keyEventsFor(combo: string): { keyCode: string; modifiers: ('control' | 'shift' | 'alt')[] } {
  const parts = combo.split('+');
  const keyCode = parts[parts.length - 1] ?? '';
  const modifiers = parts.slice(0, -1).map((p) => ({ Ctrl: 'control', Shift: 'shift', Alt: 'alt' })[p] as 'control' | 'shift' | 'alt');
  return { keyCode, modifiers };
}
