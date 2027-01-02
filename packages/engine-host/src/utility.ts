// Engine trong Electron utilityProcess (01 §2, ADR-001): main gửi `init` + MessagePort qua `process.parentPort`,
// engine trả `ready` / `audit` / `fatal` / `stopped` (contracts/engine-wire.ts). Engine API đi trên MessagePort.
import {
  API_VERSION, type EngineInitParsed, EngineInitSchema, type EngineStatus, MainControlSchema, redactSecrets,
} from '@aidev/contracts';
import { e2eDeps } from './e2e-deps.ts';
import { type Engine, type EngineOptions, keepOldData, startEngine } from './engine.ts';
import { createProviders } from './providers.ts';
import { safeMessage } from './router.ts';
import { type StationKeyChannel, type StationKeyPort, stationKeyChannel } from './station-key.ts';
import { defaultEngineGit } from './runtime.ts';
import { builtInWorkflowsDir } from './workflows.ts';
import { type ElectronPortLike, electronPortTransport } from './transports.ts';

/** Hằng số build (desktop `build/bundle.ts`); không bundle thì không tồn tại. */
declare const __AIDEV_E2E__: boolean;

/** `process.parentPort` của utilityProcess (kiểu tối thiểu, không phụ thuộc gói electron). */
export interface ParentPortLike {
  on(event: 'message', listener: (e: { data: unknown; ports?: readonly ElectronPortLike[] }) => void): unknown;
  postMessage(msg: EngineStatus): void;
}

export interface UtilityOptions {
  exit?: (code: number) => void;
  onError?: (err: unknown) => void;
  /** Ghi đè tuỳ chọn engine (test: `dbFile: ':memory:'`, timers giả). */
  engine?: Partial<Omit<EngineOptions, 'aidevHome' | 'keyring'>>;
  now?: () => number;
  /** Thay việc chép dữ liệu cũ (test). */
  keepOldData?: typeof keepOldData;
  /** Nhận cổng khoá trạm sau `init` (test). */
  onStationKey?: (port: StationKeyPort) => void;
}

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'engine_start_failed';
}

/**
 * Phụ thuộc runtime theo init: provider (`createProviders`, T-04-16), git của máy, workflow built-in
 * (`<resources>/workflows` khi đóng gói), ngôn ngữ hệ thống (F12 R13). Test ghi đè qua `opts.engine`.
 */
async function runtimeDeps(
  init: EngineInitParsed,
  override: UtilityOptions['engine'],
  onError: (err: unknown) => void,
  current: () => Engine | null,
): Promise<Pick<EngineOptions, 'providers' | 'git' | 'workflowsDir' | 'systemLanguages' | 'appVersion' | 'jevFetch'>> {
  // Bản đóng gói E2E (T-06-41, T-12-42): kịch bản provider giả, `gh` giả, máy chủ Jev giả theo env; bản phát hành gấp điều kiện thành `false`.
  const e2e = typeof __AIDEV_E2E__ === 'undefined' || __AIDEV_E2E__ ? e2eDeps(process.env, () => current()?.services.db ?? null) : undefined;
  const fakeScript = e2e?.fakeScript;
  // `e2e: true`: provider giả chỉ thật sự có ở bản đóng gói E2E — bản phát hành gấp `__AIDEV_E2E__` thành false.
  const providers =
    override?.providers ??
    (await createProviders({ e2e: true, resourcesPath: init.resourcesPath, isPackaged: init.isPackaged, aidevHome: init.aidevHome, ...(fakeScript ? { fakeScript } : {}) }));
  const git = override?.git !== undefined ? override.git : defaultEngineGit(init.aidevHome, onError, e2e?.ghPath);
  const workflowsDir = override?.workflowsDir !== undefined ? override.workflowsDir : builtInWorkflowsDir(init);
  const jevFetch = e2e?.jevFetch;
  return { providers, git, workflowsDir, systemLanguages: init.systemLanguages, ...(init.appVersion ? { appVersion: init.appVersion } : {}), ...(jevFetch ? { jevFetch } : {}) };
}

/**
 * Báo main ngay trước khi chép dữ liệu cũ (F16 R32). Việc chép và nâng chặn cả tiến trình này, nên main tự đếm 2 giây; nhường một lượt
 * để thông điệp đi hẳn trước khi bị chặn.
 */
async function copyStarted(parent: ParentPortLike): Promise<void> {
  parent.postMessage({ type: 'copying_old_data' });
  await new Promise<void>((resolve) => setImmediate(resolve));
}

/** Chạy engine theo giao thức parentPort. Trả về hàm lấy engine hiện tại (test). */
export function runUtilityProcess(parent: ParentPortLike, opts: UtilityOptions = {}): () => Engine | null {
  const onError = opts.onError ?? (() => {});
  const now = opts.now ?? Date.now;
  let engine: Engine | null = null;
  let stationKey: StationKeyChannel | null = null;
  let startup: Promise<void> | null = null;

  const fatal = (err: unknown) =>
    parent.postMessage({ type: 'fatal', code: errorCode(err), message: redactSecrets(safeMessage(err)).slice(0, 4000) });

  async function init(data: unknown, ports: readonly ElectronPortLike[] | undefined): Promise<void> {
    const parsed = EngineInitSchema.safeParse(data);
    const port = ports?.[0];
    if (!parsed.success || !port) {
      parent.postMessage({ type: 'fatal', code: 'invalid_init', message: 'init không hợp lệ hoặc thiếu MessagePort' });
      return;
    }
    const { aidevHome, keyring, forkedAt } = parsed.data;
    stationKey = stationKeyChannel(parsed.data.stationKey, (m) => parent.postMessage(m));
    opts.onStationKey?.(stationKey);
    let kept: Awaited<ReturnType<typeof keepOldData>>;
    try {
      const deps = await runtimeDeps(parsed.data, opts.engine, onError, () => engine);
      kept = await (opts.keepOldData ?? keepOldData)({ ...opts.engine, aidevHome, onError, onCopyStart: () => copyStarted(parent) });
      engine = startEngine({ ...opts.engine, ...deps, aidevHome, keyring, stationKey, onError });
    } catch (err) {
      return fatal(err);
    }
    engine.connect(electronPortTransport(port));
    const startupMs = Math.max(0, Math.round(now() - forkedAt));
    parent.postMessage({ type: 'ready', apiVersion: API_VERSION, pid: process.pid, startupMs, audit: engine.audit(), ...(kept === 'failed' ? { oldDataNotKept: true as const } : {}) });
  }

  function control(data: unknown): void {
    const msg = MainControlSchema.safeParse(data);
    if (!msg.success || !engine) return onError(new Error('engine-host: thông điệp điều khiển không hợp lệ'));
    if (msg.data.type === 'station_key') return stationKey?.onResult(msg.data);
    if (msg.data.type === 'shutdown') {
      engine.close();
      engine = null;
      parent.postMessage({ type: 'stopped' });
      return opts.exit?.(0);
    }
    try {
      engine.setKeyring(msg.data.keyring, msg.data.confirmReset);
    } catch (err) {
      onError(err);
    }
    parent.postMessage({ type: 'audit', audit: engine.audit() });
  }

  parent.on('message', (e) => {
    // Thông điệp điều khiển tới trong lúc đang khởi động → xử lý sau khi init xong (giữ thứ tự).
    if (startup) void startup.then(() => control(e.data));
    else startup = init(e.data, e.ports).catch(fatal);
  });
  return () => engine;
}
