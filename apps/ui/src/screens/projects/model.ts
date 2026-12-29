// Logic thuần của màn Projects: badge sức khoẻ (F12 R22) và tab chứa lý do (R24, AC-12-30).
import type { PROJECT_TABS, ProjectHealth, TrustState } from '@aidev/contracts';

export type ProjectTab = (typeof PROJECT_TABS)[number];
/** Tab đã làm (F12 R23: Phase 1 + Repo lớn T-12-32 + Bảo mật T-12-30 + Ràng buộc nhóm T-12-28 + Workflows T-12-48 + Checks T-12-31 + Memory T-12-33); tab khác hiện "có ở phase sau". */
export const PHASE1_TABS: ReadonlySet<ProjectTab> = new Set(['overview', 'agent', 'large-repo', 'security', 'team', 'workflows', 'checks', 'memory']);

/** Lý do ⚠ của project (R22): tin cậy theo `trust.state` (R2, R2b) + các cờ còn lại của `health`. */
/** `teamConfigDiffers` là badge ⓘ (thông tin), không phải lý do ⚠. */
export type IssueKey = 'untrusted' | 'needsRetrust' | Exclude<keyof ProjectHealth, 'trustRequired' | 'teamConfigDiffers'>;

/** Thứ tự badge = thứ tự R22; tab nơi xử lý lý do đó (R23). */
const ISSUE_TABS: ReadonlyArray<{ key: IssueKey; tab: ProjectTab }> = [
  { key: 'untrusted', tab: 'overview' },
  { key: 'needsRetrust', tab: 'overview' },
  { key: 'requiresUpdate', tab: 'team' },
  { key: 'fetchStale', tab: 'overview' },
  { key: 'identityMissing', tab: 'overview' },
];

/**
 * Badge của project. `trust.state` là nguồn chính (R22); `health.trustRequired` (cùng nghĩa "cần tin cậy lại") chỉ
 * dùng khi không có `trust` — không hiện hai badge cho cùng một lý do.
 */
export function healthIssues(h: ProjectHealth, trust?: { state: TrustState }): Array<{ key: IssueKey; tab: ProjectTab }> {
  const state = trust?.state ?? (h.trustRequired ? 'needs_retrust' : 'trusted');
  const on: Record<IssueKey, boolean> = {
    untrusted: state === 'untrusted',
    needsRetrust: state === 'needs_retrust',
    requiresUpdate: h.requiresUpdate,
    fetchStale: h.fetchStale,
    identityMissing: h.identityMissing,
  };
  return ISSUE_TABS.filter((i) => on[i.key]);
}

/** Badge ⓘ (R22): thông tin, không chặn gì, không quyết định tab mở khi bấm ⚠. */
export function healthInfos(h: ProjectHealth): Array<{ key: 'teamConfigDiffers'; tab: ProjectTab }> {
  return h.teamConfigDiffers ? [{ key: 'teamConfigDiffers', tab: 'overview' }] : [];
}

/** AC-12-30: tab chứa lý do ⚠ đầu tiên; không có ⚠ → Tổng quan. */
export function tabForHealth(h: ProjectHealth, trust?: { state: TrustState }): ProjectTab {
  return healthIssues(h, trust)[0]?.tab ?? 'overview';
}
