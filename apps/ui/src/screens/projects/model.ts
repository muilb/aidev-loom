// Logic thuần của màn Projects: badge sức khoẻ (F12 R22) và tab chứa lý do (R24, AC-12-30).
import type { PROJECT_TABS, ProjectHealth } from '@aidev/contracts';

export type ProjectTab = (typeof PROJECT_TABS)[number];
/** Tab có ở Phase 1 (F12 R23); tab khác hiện "có ở phase sau". */
export const PHASE1_TABS: ReadonlySet<ProjectTab> = new Set(['overview', 'agent']);


/** Thứ tự badge = thứ tự R22; tab nơi xử lý lý do đó (R23). */
const ISSUES: ReadonlyArray<{ key: keyof ProjectHealth; tab: ProjectTab }> = [
  { key: 'trustRequired', tab: 'overview' },
  { key: 'requiresUpdate', tab: 'team' },
  { key: 'fetchStale', tab: 'overview' },
  { key: 'identityMissing', tab: 'overview' },
];

export function healthIssues(h: ProjectHealth): Array<{ key: keyof ProjectHealth; tab: ProjectTab }> {
  return ISSUES.filter((i) => h[i.key]);
}

/** AC-12-30: tab chứa lý do ⚠ đầu tiên; không có ⚠ → Tổng quan. */
export function tabForHealth(h: ProjectHealth): ProjectTab {
  return healthIssues(h)[0]?.tab ?? 'overview';
}
