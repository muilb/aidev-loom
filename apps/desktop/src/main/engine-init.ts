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
  /** `app.getPreferredSystemLanguages()`: ngôn ngữ của app khi người dùng chưa chọn (F12 R13). */
  systemLanguages: readonly string[];
}

/** Giới hạn của `EngineInit.appVersion` trong contracts; ngoài khoảng thì bỏ trường (engine ghi `unknown`) thay vì làm hỏng init. */
const APP_VERSION_MAX = 64;
/** Giới hạn của `EngineInit.systemLanguages`; danh sách theo thứ tự ưu tiên nên bỏ phần cuối. */
const LANGUAGES_MAX = 32;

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
    systemLanguages: o.systemLanguages.slice(0, LANGUAGES_MAX),
    ...(v && v.length <= APP_VERSION_MAX ? { appVersion: v } : {}),
  };
}
