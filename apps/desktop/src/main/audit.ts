// Bridge khoá audit của desktop (01 §4, F12 R12b, ADR-007, T-16-12): `window.aidev.audit.{state, rotateKey, resetKey}`.
// Main làm việc với safeStorage (audit-keys.ts) rồi gửi keyring mới cho engine qua kênh điều khiển; engine ghi
// `key_rotated` / `key_reset`. `state()` KHÔNG BAO GIỜ chứa vật liệu khoá (AC-12-36). Không import electron.
import {
  type AuditKeyStatus, type AuditKeyring, ApiFailure, ENGINE_UNAVAILABLE, KEY_RESET_REASON_MAX, KeyResetReasonSchema, apiError,
} from '@aidev/contracts';
import { type Cipher, type KeyFile, type KeyringLoad, NoSafeStorageError, addKey, loadKeyring } from './audit-keys.ts';
import type { EngineState } from './engine-link.ts';
import type { Log } from './log.ts';

/** Cùng bộ tên với kênh main ⇄ engine (01 §4). */
export type AuditStatus = AuditKeyStatus;

/** Kết quả `window.aidev.audit.state()` (01 §4). */
export interface AuditState {
  status: AuditStatus;
  activeKeyId?: string;
  createdAt?: string;
  keyCount: number;
  /** Chỉ khi `no_safe_storage`: màn hình dùng hướng dẫn riêng của hệ này. */
  help?: 'linux';
}

/** Phía engine mà bridge audit cần (EngineLink). */
export interface EngineKeyPort {
  /** Trạng thái kết nối engine hiện tại: chỉ đổi khoá khi `ready`. */
  state(): EngineState;
  /** Trạng thái khoá engine báo gần nhất (`null` = chưa `ready`). */
  audit(): AuditKeyStatus | null;
  /** Gửi `MainControl keyring`, resolve với trạng thái engine báo lại. */
  setKeyring(keyring: AuditKeyring | null, confirmReset?: string): Promise<AuditKeyStatus>;
}

export interface AuditKeys {
  /** Keyring gửi kèm `init` (`null` = không có safeStorage, hoặc tệp khoá hỏng). */
  readonly initialKeyring: AuditKeyring | null;
  /** Keyring cho engine mở lại (01 §2 ý 2): sau `rotateKey` / `resetKey` là keyring mới, không phải `initialKeyring`. */
  currentKeyring(): AuditKeyring | null;
  connect(engine: EngineKeyPort): void;
  state(): AuditState;
  rotateKey(): Promise<AuditState>;
  resetKey(reason: unknown): Promise<AuditState>;
}

/** Độ dài tối đa của lý do `key_reset` (AC-12-42) — lấy từ contracts. */
export const RESET_REASON_MAX = KEY_RESET_REASON_MAX;

/**
 * Lý do `key_reset` (AC-12-42): văn bản tự do người dùng nhập, kiểm bằng đúng `KeyResetReasonSchema` mà engine dùng cho
 * `MainControl.confirmReset` (không rỗng sau khi bỏ khoảng trắng, ≤ 500 ký tự). Main gửi nguyên văn; engine ghi bản
 * đã trim vào `key_reset.reason`.
 */
export function isResetReason(x: unknown): x is string {
  return KeyResetReasonSchema.safeParse(x).success;
}

/**
 * Tệp khoá hỏng hẳn (không biết id khoá nào): engine nhận keyring giữ chỗ không có vật liệu → báo `active_key_lost`
 * (không phải `no_safe_storage`), nên command trả `audit_unavailable` với `reason: 'active_key_lost'` và UI dẫn tới
 * "Tạo khoá mới" (F13 R4b). Keyring này chỉ ở bộ nhớ, không ghi ra tệp.
 */
export const UNREADABLE_RING: AuditKeyring = { activeKeyId: 'unreadable', keys: [{ id: 'unreadable', keyHex: null }] };

function conflict(message: string, reason: string): ApiFailure {
  return new ApiFailure(apiError('conflict', message, { reason }));
}

function engineUnavailable(): ApiFailure {
  return conflict('Engine đang không chạy', ENGINE_UNAVAILABLE);
}

export interface OpenAuditKeysOptions {
  home: string;
  cipher: Cipher;
  log: Log;
  /** Chỉ bản E2E: vật liệu khoá đầu tiên đã biết (AC-12-36). */
  firstKey?: Buffer;
  now?: () => Date;
}

/** Mở (hoặc tạo lần đầu) keyring trước khi fork engine (ADR-007 Quyết định 2). */
export async function openAuditKeys(opts: OpenAuditKeysOptions): Promise<AuditKeys> {
  const now = opts.now ?? (() => new Date());
  let load: KeyringLoad;
  try {
    load = await loadKeyring(opts.home, opts.cipher, { now: now(), ...(opts.firstKey ? { firstKey: opts.firstKey } : {}) });
  } catch (err) {
    // Lỗi I/O khi tạo tệp lần đầu: không có keyring → engine không ghi event; không rơi về lưu khoá rõ.
    opts.log('audit:load-error', { code: (err as NodeJS.ErrnoException).code ?? 'unknown' });
    load = err instanceof NoSafeStorageError ? { status: 'no_safe_storage' } : { status: 'active_key_lost', file: 'unreadable', ring: null, lost: [] };
  }
  logLoad(opts.log, load);
  return new AuditKeysImpl(opts, load, now);
}

function logLoad(log: Log, load: KeyringLoad): void {
  if (load.status === 'no_safe_storage') return log('audit:keyring', { status: load.status });
  const keyCount = load.file === 'unreadable' ? 0 : load.file.keys.length;
  const extra = load.status === 'ok' ? { created: load.created, reEncrypted: load.reEncrypted } : { unreadable: load.file === 'unreadable' };
  log('audit:keyring', { status: load.status, keyCount, lost: load.lost.length, ...extra });
}

class AuditKeysImpl implements AuditKeys {
  readonly initialKeyring: AuditKeyring | null;
  private load: KeyringLoad;
  private engine: EngineKeyPort | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly opts: OpenAuditKeysOptions;
  private readonly now: () => Date;

  constructor(opts: OpenAuditKeysOptions, load: KeyringLoad, now: () => Date) {
    this.opts = opts;
    this.load = load;
    this.now = now;
    this.initialKeyring = AuditKeysImpl.ringOf(load);
  }

  private static ringOf(load: KeyringLoad): AuditKeyring | null {
    return load.status === 'no_safe_storage' ? null : (load.ring ?? UNREADABLE_RING);
  }

  currentKeyring(): AuditKeyring | null {
    return AuditKeysImpl.ringOf(this.load);
  }

  connect(engine: EngineKeyPort): void {
    this.engine = engine;
  }

  state(): AuditState {
    const load = this.load;
    if (load.status === 'no_safe_storage') return { status: 'no_safe_storage', keyCount: 0, ...(this.opts.cipher.help ? { help: this.opts.cipher.help } : {}) };
    // Engine biết chuỗi đang ký bằng khoá nào: khoá đó không có trong keyring (vd. tệp khoá bị xoá rồi tạo lại) → mất.
    const lost = load.status === 'active_key_lost' || this.engine?.audit() === 'active_key_lost';
    const status: AuditStatus = lost ? 'active_key_lost' : 'ok';
    if (load.file === 'unreadable') return { status, keyCount: 0 };
    const file: KeyFile = load.file;
    const active = file.keys.find((k) => k.id === file.activeKeyId);
    return { status, activeKeyId: file.activeKeyId, ...(active ? { createdAt: active.createdAt } : {}), keyCount: file.keys.length };
  }

  rotateKey(): Promise<AuditState> {
    return this.serial(async () => {
      if (this.state().status !== 'ok') throw conflict('Chỉ xoay khoá khi trạng thái khoá audit là ok', 'audit_state');
      return this.replaceKey(undefined);
    });
  }

  resetKey(reason: unknown): Promise<AuditState> {
    return this.serial(async () => {
      if (!isResetReason(reason)) {
        throw new ApiFailure(apiError('invalid_input', 'Lý do tạo khoá mới không hợp lệ', { reason: 'reset_reason' }));
      }
      if (this.state().status !== 'active_key_lost') throw conflict('Chỉ tạo khoá mới khi khoá đang dùng đã mất', 'audit_state');
      return this.replaceKey(reason);
    });
  }

  /**
   * Chỉ đổi khoá khi engine sẵn sàng (kiểm cả ngay trước khi ghi tệp). Ghi tệp trước, gửi engine sau: crash giữa hai
   * bước chỉ để lại một khoá thừa (ADR-007 Quyết định 4).
   */
  private async replaceKey(confirmReset: string | undefined): Promise<AuditState> {
    const load = this.load;
    const engine = this.engine;
    if (load.status === 'no_safe_storage') throw conflict('safeStorage không khả dụng', 'no_safe_storage');
    const engineReady = (): boolean => engine?.state() === 'ready';
    if (!engine || !engineReady()) throw engineUnavailable();
    const next = await addKey(this.opts.home, this.opts.cipher, load, this.now(), () => {
      if (!engineReady()) throw engineUnavailable();
    });
    this.load = { status: 'ok', file: next.file, ring: next.ring, lost: load.lost, created: false, reEncrypted: 0 };
    const audit = await engine.setKeyring(next.ring, confirmReset);
    this.opts.log(confirmReset ? 'audit:reset' : 'audit:rotate', { keyCount: next.file.keys.length, engineAudit: audit });
    return this.state();
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
