// Mở một màn từ chỗ có thể nằm trong cửa sổ phụ (F16 R12).
import type { ScreenId } from '../screens/ids.ts';
import type { ScreenTarget, ShellApi } from './context.tsx';
import { navigateTarget, windowNavBridge } from './window-bridge.ts';

/**
 * Mở đúng nơi khi bấm một mục hay một nút. Cửa sổ phụ (R12) có bridge → mở ở cửa sổ làm việc của project (`focusMain`), trả `true`;
 * không thì điều hướng trong khung này. Bridge chở cả `target` sang cửa sổ chính (T-16-33).
 */
export function openFrom(shell: ShellApi, screen: ScreenId, location?: string, target?: ScreenTarget): boolean {
  const bridge = shell.windowKind === 'session' ? windowNavBridge() : null;
  if (bridge) bridge.focusMain(navigateTarget(screen, location, target, screen === 'settings' ? null : shell.windowProjectId));
  else shell.navigate(screen, location, target);
  return bridge !== null;
}
