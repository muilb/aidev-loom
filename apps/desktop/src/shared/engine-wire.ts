// Thông điệp main ⇄ engine qua MessagePort (01 §2) — bản TẠM của T-16-01.
// Engine thật (engine-host, T-04-07 của luồng N-a) thay giao thức này ở T-16-02; chỉ giữ phần main cần để
// kiểm engine sống: `init` (kèm MessagePort) → `ready`, `ping` → `pong`.

/** main → engine, gửi qua `child.postMessage(init, [port])` cùng một MessagePort. */
export interface EngineInit {
  type: 'init';
  /** `<AIDEV_HOME>` đã resolve (01 §5.1). */
  aidevHome: string;
  isPackaged: boolean;
  /** `process.resourcesPath` của main — engine tự tính đường dẫn binary trong `app.asar.unpacked` (ADR-001). */
  resourcesPath: string;
  /** Thời điểm main gọi `utilityProcess.fork` (`Date.now()`), để đo khởi động. */
  forkedAt: number;
}

/** main → engine qua port. */
export type MainToEngine = { type: 'ping'; id: number };

/** engine → main qua port. */
export type EngineToMain =
  | { type: 'ready'; pid: number; startupMs: number; versions: { node: string; electron: string } }
  | { type: 'pong'; id: number };

export function isEngineInit(v: unknown): v is EngineInit {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    o['type'] === 'init' &&
    typeof o['aidevHome'] === 'string' &&
    typeof o['isPackaged'] === 'boolean' &&
    typeof o['resourcesPath'] === 'string' &&
    typeof o['forkedAt'] === 'number'
  );
}

export function isMainToEngine(v: unknown): v is MainToEngine {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return o['type'] === 'ping' && Number.isSafeInteger(o['id']);
}

export function isEngineToMain(v: unknown): v is EngineToMain {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o['type'] === 'pong') return Number.isSafeInteger(o['id']);
  return o['type'] === 'ready' && typeof o['pid'] === 'number' && typeof o['startupMs'] === 'number';
}
