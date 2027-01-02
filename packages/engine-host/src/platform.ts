// Bảng nền tảng của app desktop (T-16-81, ADR-049): tên file, thư mục gói, loại gói, nơi để Claude và Codex trong gói.
// Khâu đóng gói (`apps/desktop/build`, `scripts`) và engine lúc chạy cùng đọc bảng này, nên hai bên không lệch nhau.
// Thêm hệ mới = thêm một dòng. File này không import gì: script build nạp nó mà không kéo theo cả engine.

export interface DesktopPlatform {
  /** Cũng là đuôi tên các gói dựng sẵn: SDK Claude, Codex, koffi, better-sqlite3. */
  id: 'win32-x64' | 'linux-x64';
  /** Loại gói cài, đúng tên target của electron-builder. */
  packageType: 'nsis' | 'deb';
  /** Thư mục gói mà electron-builder tạo (`--dir`). */
  unpackedDir: string;
  appExe: string;
  claudeExe: string;
  codexExe: string;
  /** Tên thư mục trong `vendor/` của gói native Codex. */
  codexTriple: string;
  /** File đi trong gói Codex mà không kèm giấy phép (tương đối `<triple>`, dấu `/`) → bản giấy phép để ở `build/licenses/`. */
  codexToolLicenses: Readonly<Record<string, string>>;
}

export const WINDOWS: DesktopPlatform = {
  id: 'win32-x64',
  packageType: 'nsis',
  unpackedDir: 'win-unpacked',
  appExe: 'aidev.exe',
  claudeExe: 'claude.exe',
  codexExe: 'codex.exe',
  codexTriple: 'x86_64-pc-windows-msvc',
  codexToolLicenses: { 'codex-path/rg.exe': 'ripgrep.txt' },
};

export const LINUX: DesktopPlatform = {
  id: 'linux-x64',
  packageType: 'deb',
  unpackedDir: 'linux-unpacked',
  appExe: 'aidev',
  claudeExe: 'claude',
  codexExe: 'codex',
  codexTriple: 'x86_64-unknown-linux-musl',
  codexToolLicenses: { 'codex-path/rg': 'ripgrep.txt', 'codex-resources/bwrap': 'bubblewrap.txt' },
};

export const PLATFORMS: readonly DesktopPlatform[] = [WINDOWS, LINUX];

/** Máy đang chạy. Nơi khác nhận giá trị này, không tự hỏi lại. */
export const HOST: { readonly platform: string; readonly arch: string } = { platform: process.platform, arch: process.arch };

export function platformById(id: string): DesktopPlatform {
  const found = PLATFORMS.find((p) => p.id === id);
  if (!found) throw new Error(`Nền tảng không hỗ trợ: ${id} (có: ${PLATFORMS.map((p) => p.id).join(', ')})`);
  return found;
}

/** Nơi để file chạy của Claude, tương đối gốc app; trong gói nằm dưới `app.asar.unpacked` (ADR-001). */
export const claudeExePath = (p: DesktopPlatform): string[] => ['out', 'vendor', 'claude', p.claudeExe];

/** Nơi để `vendor/<triple>` của Codex, tương đối gốc app; giữ bố cục `bin/`, `codex-path/`, `codex-resources/` (ADR-001). */
export const codexVendorPath = (p: DesktopPlatform): string[] => ['out', 'vendor', 'codex', p.codexTriple];

export const codexExePath = (p: DesktopPlatform): string[] => [...codexVendorPath(p), 'bin', p.codexExe];
