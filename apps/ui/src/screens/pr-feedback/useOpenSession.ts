// Mở session khác từ dòng góp ý và màn chọn (T-10-40). Cửa sổ phụ chỉ của một session (F16 R12) nên mở ở cửa sổ làm việc.
import type { Id } from '@aidev/contracts';
import { useContext } from 'react';
import { ShellContext } from '../../shell/context.tsx';
import { navigateTarget, windowNavBridge } from '../../shell/window-bridge.ts';

/** Khung session dựng được cả khi không có `<Shell>`, nên không dùng `useShell()` (ném lỗi) ở đây. */
export function useOpenSession(): (id: Id) => void {
  const shell = useContext(ShellContext);
  return (id) => {
    const bridge = shell?.windowKind === 'session' ? windowNavBridge() : undefined;
    if (bridge) bridge.focusMain(navigateTarget('sessions', id, undefined, shell?.windowProjectId ?? null));
    else shell?.navigate('sessions', id);
  };
}
