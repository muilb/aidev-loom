// Thông điệp `init` main → engine (contracts/engine-wire.ts). Tách khỏi engine.ts (import electron) để test thuần.
import type { AuditKeyring, EngineInit } from '@aidev/contracts';

export interface EngineInitOptions {
  aidevHome: string;
  isPackaged: boolean;
  resourcesPath: string;
  /** `null` = `safeStorage` không khả dụng / chưa có keyring → engine không ghi event (F13 R4b). */
  keyring: AuditKeyring | null;
  /** Khoá máy để nối trạm (F17 R31); `null` = chưa nối. */
  stationKey: string | null;
  /** `app.getVersion()`: engine ghi vào gói chẩn đoán (`diagnostics.export`, manifest `versions.app`). */
  appVersion?: string;
}

/** Giới hạn của `EngineInit.appVersion` trong contracts; ngoài khoảng thì bỏ trường (engine ghi `unknown`) thay vì làm hỏng init. */
const APP_VERSION_MAX = 64;

export function engineInit(o: EngineInitOptions, forkedAt: number): EngineInit {
  const v = o.appVersion;
  return {
    type: 'init',
    aidevHome: o.aidevHome,
    isPackaged: o.isPackaged,
    resourcesPath: o.resourcesPath,
    forkedAt,
    keyring: o.keyring,
    stationKey: o.stationKey,
    ...(v && v.length <= APP_VERSION_MAX ? { appVersion: v } : {}),
  };
}
