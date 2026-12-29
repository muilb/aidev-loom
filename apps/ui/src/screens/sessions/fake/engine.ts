// Handler giả của màn Sessions cho engine giả: `session.tree` (lọc, tìm, ≤ 50 gốc / trang theo thư mục),
// `settings.get` / `settings.update` (nhóm `ui`). Hành vi theo hợp đồng contracts, không phải engine thật.
import {
  APP_BUDGET_CAP,
  DEFAULT_CHAT_BUDGET,
  TREE_BUDGET_CAP,
  TREE_PAGE_ROOTS,
  type AppSettings,
  applyUiPatch,
  type Id,
  type ProjectBrief,
  type SessionNode,
  type SessionTree,
  type TreeFilter,
  needsUser,
  settingsView,
} from '@aidev/contracts';
import type { FakeEngine } from '../../../dev/fake-engine.ts';
import { HEALTHY } from './tree.ts';

export interface FakeTreeStore {
  chats: number;
  loose: SessionNode[];
  projects: { project: ProjectBrief; roots: SessionNode[] }[];
}

export function fakeSettings(): AppSettings {
  return {
    general: { language: 'vi', theme: 'system', notifications: true, iconLabels: false, closeAction: 'tray' },
    limits: { maxParallel: 2, maxPerProject: 2, providers: {} },
    budget: { chat: { ...DEFAULT_CHAT_BUDGET }, session: { ...APP_BUDGET_CAP }, tree: { ...TREE_BUDGET_CAP } },
    agents: { roles: {} },
    security: { readScope: 'worktree', guards: [] },
    ui: {
      lastScreen: 'sessions',
      selectedProjectId: null,
      sidebar: {},
      collapsedProjects: [],
      sessions: { view: 'empty', openSessionId: null },
      projects: { projectId: null, tab: 'overview' },
      settings: { category: 'general' },
      lastWorkflow: {},
      workflows: { projectId: null, workflow: null },
      memory: { projectId: null },
      audit: { projectId: null },
    },
  };
}

function matches(n: SessionNode, filter: TreeFilter, q: string): boolean {
  if (filter === 'archived' ? !n.archived : n.archived) return false;
  if (filter === 'needs_me' && !needsUser(n)) return false;
  if (filter === 'running' && n.state !== 'running') return false;
  if (filter === 'failed' && n.state !== 'failed') return false;
  return q === '' || `${n.title}\n${n.workflowTitle}`.toLowerCase().includes(q);
}

/**
 * Như `service-views` (T-01-08): có lọc / từ khoá → cha vẫn hiện để giữ ngữ cảnh nhưng chỉ kèm con khớp; `childCount`
 * và chấm cam phụ tính trên đủ con (AC-01-03, AC-01-04).
 */
function withVisibleChildren(r: SessionNode, filter: TreeFilter, q: string): SessionNode {
  const kids = r.children ?? [];
  const derived = { ...r, childCount: Math.max(r.childCount, kids.length), needsYouDescendant: r.needsYouDescendant || kids.some(needsUser) };
  if (filter === 'all' && q === '') return derived;
  const { children: _all, ...rest } = derived;
  const shown = kids.filter((c) => matches(c, filter, q));
  return shown.length > 0 ? { ...rest, children: shown } : rest;
}

function page(roots: SessionNode[], filter: TreeFilter, q: string, cursor?: string) {
  const all = roots.filter((r) => matches(r, filter, q) || (r.children ?? []).some((c) => matches(c, filter, q)));
  const start = cursor ? Number(cursor.slice(2)) : 0;
  const end = start + TREE_PAGE_ROOTS;
  return { roots: all.slice(start, end).map((r) => withVisibleChildren(r, filter, q)), nextCursor: end < all.length ? `t:${end}` : null };
}

export function registerFakeSessions(engine: FakeEngine, store: FakeTreeStore, settings: AppSettings = fakeSettings()): void {
  engine.handle('session.tree', ({ filter, query, projectId, cursor }): SessionTree => {
    const q = (query ?? '').toLowerCase();
    const one = projectId !== undefined;
    return {
      chats: store.chats,
      loose: !one || projectId === null ? page(store.loose, filter, q, cursor) : { roots: [], nextCursor: null },
      projects: store.projects
        .filter((p) => !one || p.project.id === (projectId as Id | null))
        .map((p) => ({ project: p.project, health: HEALTHY, ...page(p.roots, filter, q, cursor) })),
    };
  });
  let current = settings;
  engine.handle('settings.get', () => settingsView(current));
  engine.handle('settings.update', (patch) => {
    current = { ...current, ui: applyUiPatch(current.ui, patch.ui ?? {}) };
    return current;
  });
}
