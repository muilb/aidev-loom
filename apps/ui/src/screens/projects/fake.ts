// Dữ liệu giả cho query / command project (F12 §6) trên engine giả. Engine thật: luồng B (T-12-01, T-12-02).
import { ApiFailure, apiError, type Project } from '@aidev/contracts';
import type { ApiName, ApiOutput, ApiParsedInput } from '@aidev/contracts';

/** Handler engine giả, cùng dạng `FakeHandler` của dev/fake-engine.ts (khai lại để không tạo vòng import). */
type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };

type FakeProject = Project;

export const FAKE_PROJECT_IDS = {
  webShop: '01JF0000000000000000000001',
  api: '01JF0000000000000000000002',
} as const;

const HEALTH_OK = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false };

export function fakeProject(over: Partial<FakeProject> & Pick<FakeProject, 'id' | 'name' | 'path'>): FakeProject {
  return {
    createdAt: Date.UTC(2026, 11, 1, 9),
    remote: null,
    baseBranch: 'main',
    lastFetchAt: null,
    identity: { name: 'Dev', email: 'dev@example.test' },
    trusted: true,
    health: { ...HEALTH_OK },
    ...over,
  };
}

export function defaultFakeProjects(): FakeProject[] {
  return [
    fakeProject({ id: FAKE_PROJECT_IDS.webShop, name: 'web-shop', path: 'D:\\repos\\web shop', remote: 'https://example.test/web-shop.git' }),
    fakeProject({ id: FAKE_PROJECT_IDS.api, name: 'api', path: 'D:\\repos\\api' }),
  ];
}

export interface FakeProjectsStore {
  list(): FakeProject[];
  handlers: Pick<FakeHandlers, 'projects.list' | 'projects.health'>;
}

export function createFakeProjects(initial: FakeProject[] = defaultFakeProjects()): FakeProjectsStore {
  const items = [...initial];
  const find = (id: string): FakeProject => {
    const p = items.find((x) => x.id === id);
    if (!p) throw new ApiFailure(apiError('not_found', `fake: project ${id}`));
    return p;
  };
  return {
    list: () => items,
    handlers: {
      'projects.list': () => ({ items: items.map((project) => ({ project, running: 0, waiting: 0 })) }),
      'projects.health': ({ projectId }) => ({
        items: (projectId === undefined ? items : [find(projectId)]).map((p) => ({ projectId: p.id, health: p.health })),
      }),
    },
  };
}
