// `<AIDEV_HOME>` (01 §5.1): mặc định là thư mục userData của Electron; đặt biến AIDEV_HOME thì
// userData = <AIDEV_HOME>/electron (để `Local State` — khoá safeStorage — đi cùng dữ liệu).
import path from 'node:path';

export interface HomeLayout {
  /** Thư mục dữ liệu aidev (DB, sessions, logs…). */
  aidevHome: string;
  /** userData của Electron phải đặt lại (khi có AIDEV_HOME), hoặc `null` = giữ mặc định. */
  userDataOverride: string | null;
}

export function resolveHome(env: NodeJS.ProcessEnv, defaultUserData: string): HomeLayout {
  const raw = env['AIDEV_HOME']?.trim();
  if (!raw) return { aidevHome: defaultUserData, userDataOverride: null };
  const aidevHome = path.resolve(raw);
  return { aidevHome, userDataOverride: path.join(aidevHome, 'electron') };
}

/** `<AIDEV_HOME>/logs/main-YYYYMMDD.log` (cùng kiểu tên với `engine-YYYYMMDD.log` của 01 §5.1). */
export function mainLogFile(aidevHome: string, at: Date = new Date()): string {
  const d = `${at.getFullYear()}${String(at.getMonth() + 1).padStart(2, '0')}${String(at.getDate()).padStart(2, '0')}`;
  return path.join(aidevHome, 'logs', `main-${d}.log`);
}
