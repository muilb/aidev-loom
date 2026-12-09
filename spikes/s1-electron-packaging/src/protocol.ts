// Thông điệp main ⇄ engine (qua MessagePort) và main ⇄ renderer (qua preload). Chỉ type — spike S1/S8.

/** main → engine, gửi qua `child.postMessage(init, [port])` cùng một MessagePort. */
export interface EngineInit {
  type: 'init';
  /** `smoke`: chỉ kiểm binary (`--version`), không gọi model — dùng cho E2E/CI. `real`: 1 lượt mỗi SDK. */
  mode: 'smoke' | 'real';
  isPackaged: boolean;
  /** `process.resourcesPath` của main (packaged) — engine tự tính đường dẫn binary. */
  resourcesPath: string;
  /** `app.getAppPath()` — dev: thư mục package spike. */
  appPath: string;
  /** Thời điểm main gọi `utilityProcess.fork` (ms, `Date.now()`), để đo khởi động. */
  forkedAt: number;
}

export interface BinaryCheck {
  name: 'claude' | 'codex';
  path: string;
  exists: boolean;
  /** Kết quả `--version` (đã cắt), hoặc thông báo lỗi. */
  version: string;
  ok: boolean;
  ms: number;
}

export interface TurnResult {
  sdk: 'claude-agent-sdk' | 'codex-sdk';
  ok: boolean;
  model: string;
  /** Câu trả lời (đã cắt ngắn) hoặc lỗi. */
  text: string;
  ms: number;
  /** Ví dụ "đang chờ đăng nhập Codex". */
  note?: string;
}

/** engine → main. */
export type EngineMessage =
  | { type: 'ready'; pid: number; startupMs: number; versions: Record<string, string> }
  | { type: 'binaries'; checks: BinaryCheck[] }
  | { type: 'turn'; result: TurnResult }
  | { type: 'done' }
  | { type: 'log'; text: string };

/** Trạng thái main tổng hợp, renderer đọc qua preload. */
export interface SpikeStatus {
  engineReady: boolean;
  engineStartupMs: number | null;
  binaries: BinaryCheck[];
  turns: TurnResult[];
  done: boolean;
}

/** API tối thiểu preload phơi ra `window.aidevSpike` (01 §6.4: một preload, API tối thiểu). */
export interface SpikeApi {
  ping(): Promise<string>;
  status(): Promise<SpikeStatus>;
}
