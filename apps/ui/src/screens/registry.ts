// Danh sách màn của app (F16 R2). Nguồn duy nhất cho thanh icon và router của khung (C1, T-16-05).
// Mỗi màn một thư mục `screens/<thư mục>/` — luồng làn 1 chỉ điền thư mục màn của mình (README phase1 §5):
//   sessions → C2 (F01, F03, F04) · projects, settings → D (F12) · còn lại giữ chỗ.
// Component nạp lười (mỗi màn một chunk); thứ tự trong mảng = thứ tự trên thanh icon.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { tKey } from '../i18n/keys.ts';
import { screenHasSidebar, type ScreenId } from './ids.ts';

export { DEFAULT_SCREEN, isScreenId, SCREEN_IDS, type ScreenId } from './ids.ts';

export interface ScreenDef {
  id: ScreenId;
  /** Nhãn / tooltip trên thanh icon (F16 R2), khoá i18n `<ns>:<khoá>`. */
  labelKey: string;
  /** `top`: nhóm màn chính; `bottom`: Cần bạn + Settings ở đáy thanh icon (F16 R2). */
  placement: 'top' | 'bottom';
  /** Cần bạn ẩn sidebar (F16 R2). */
  hasSidebar: boolean;
  component: LazyExoticComponent<ComponentType>;
}

export const SCREENS: readonly ScreenDef[] = [
  {
    id: 'sessions',
    labelKey: tKey('f16:screen.sessions'),
    placement: 'top',
    hasSidebar: screenHasSidebar('sessions'),
    component: lazy(() => import('./sessions/index.tsx')),
  },
  {
    id: 'workflows',
    labelKey: tKey('f16:screen.workflows'),
    placement: 'top',
    hasSidebar: screenHasSidebar('workflows'),
    component: lazy(() => import('./workflows/index.tsx')),
  },
  {
    id: 'projects',
    labelKey: tKey('f16:screen.projects'),
    placement: 'top',
    hasSidebar: screenHasSidebar('projects'),
    component: lazy(() => import('./projects/index.tsx')),
  },
  {
    id: 'memory',
    labelKey: tKey('f16:screen.memory'),
    placement: 'top',
    hasSidebar: screenHasSidebar('memory'),
    component: lazy(() => import('./memory/index.tsx')),
  },
  {
    id: 'audit',
    labelKey: tKey('f16:screen.audit'),
    placement: 'top',
    hasSidebar: screenHasSidebar('audit'),
    component: lazy(() => import('./audit/index.tsx')),
  },
  {
    id: 'board',
    labelKey: tKey('f16:screen.board'),
    placement: 'top',
    hasSidebar: screenHasSidebar('board'),
    component: lazy(() => import('./board/index.tsx')),
  },
  {
    id: 'needsYou',
    labelKey: tKey('f16:screen.needsYou'),
    placement: 'bottom',
    hasSidebar: screenHasSidebar('needsYou'),
    component: lazy(() => import('./needs-you/index.tsx')),
  },
  {
    id: 'settings',
    labelKey: tKey('f16:screen.settings'),
    placement: 'bottom',
    hasSidebar: screenHasSidebar('settings'),
    component: lazy(() => import('./settings/index.tsx')),
  },
];

export function getScreen(id: ScreenId): ScreenDef {
  const s = SCREENS.find((x) => x.id === id);
  if (!s) throw new Error(`unknown screen: ${id}`);
  return s;
}
