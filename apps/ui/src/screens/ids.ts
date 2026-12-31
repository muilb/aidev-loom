// Id màn và thuộc tính tĩnh của màn (F16 R2) — KHÔNG import component nào.
// Khung (`shell/context.tsx`, `shell/layout-state.ts`, …) chỉ import từ đây; `registry.ts` (nạp lười
// component của màn) import file này. Màn dùng `useShell` / `useScreenLocation` vì thế không tạo vòng import.

export const SCREEN_IDS = ['sessions', 'workflows', 'projects', 'memory', 'audit', 'board', 'needsYou', 'settings'] as const;
export type ScreenId = (typeof SCREEN_IDS)[number];

/** Màn mặc định khi chưa có bố cục đã lưu (F16 R2: Sessions). */
export const DEFAULT_SCREEN: ScreenId = 'sessions';

/** Cần bạn ẩn sidebar (F16 R2); các màn khác có sidebar. */
const NO_SIDEBAR: ReadonlySet<ScreenId> = new Set<ScreenId>(['needsYou']);

export function screenHasSidebar(id: ScreenId): boolean {
  return !NO_SIDEBAR.has(id);
}

export function isScreenId(x: unknown): x is ScreenId {
  return typeof x === 'string' && (SCREEN_IDS as readonly string[]).includes(x);
}
