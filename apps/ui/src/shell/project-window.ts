// Cửa sổ của một project (F16 §4.9, T-16-41): cùng khung với cửa sổ chính, khoá theo một project (R24).
import { useMemo } from 'react';
import type { ShellApi } from './context.tsx';
import { navigateTarget, windowNavBridge } from './window-bridge.ts';

/**
 * `ShellApi` của cửa sổ project: project đang chọn không đổi được; Settings (cấp app) và project khác mở ở cửa sổ chính
 * qua bridge. Cửa sổ loại khác giữ nguyên `base`.
 */
export function useProjectWindowApi(base: ShellApi): ShellApi {
  return useMemo<ShellApi>(() => {
    const own = base.windowProjectId;
    if (base.windowKind !== 'project') return base;
    return {
      ...base,
      selectedProjectId: own,
      selectProject: () => {},
      navigate: (screen, objectId, target) => {
        const otherProject = screen === 'projects' && typeof objectId === 'string' && objectId !== own;
        if (screen !== 'settings' && !otherProject) base.navigate(screen, objectId, target);
        else windowNavBridge()?.focusMain(navigateTarget(screen, objectId, target, otherProject ? objectId : null));
      },
    };
  }, [base]);
}
