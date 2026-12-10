// Dữ liệu giả cho query / command project (F12 §6) trên engine giả. Engine thật: luồng B (T-12-01, T-12-02, T-12-12).
// Quy ước đường dẫn cho `project.register` (để dev / test chạm được mọi nhánh lỗi, AC-12-01, AC-12-31):
//   kết thúc bằng `\src` → không phải gốc repo (gốc = thư mục cha) · chứa `empty` → chưa có commit ·
//   chứa `noident` → thiếu danh tính + không có remote · chứa `checks` → có lệnh check cần tin cậy (R2).
import { ApiFailure, apiError, type Project, type TrustCommand } from '@aidev/contracts';
import type { ApiName, ApiOutput, ApiParsedInput } from '@aidev/contracts';

/** Handler engine giả, cùng dạng `FakeHandler` của dev/fake-engine.ts (khai lại để không tạo vòng import). */
type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };

type FakeProject = Project;

export const FAKE_PROJECT_IDS = {
  webShop: '01JF0000000000000000000001',
  api: '01JF0000000000000000000002',
} as const;

const HEALTH_OK = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false };
export const FAKE_COMMANDS_HASH = 'c'.repeat(64);

export function fakeProject(over: Partial<FakeProject> & Pick<FakeProject, 'id' | 'name' | 'path'>): FakeProject {
  return {
    createdAt: Date.UTC(2026, 11, 1, 9),
    remote: null,
    baseBranch: 'main',
    lastFetchAt: null,
    identity: { name: 'Dev', email: 'dev@example.test' },
    trust: { state: 'trusted' },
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

type ProjectHandlerName = 'projects.list' | 'projects.health' | 'project.register' | 'project.update' | 'project.remove' | 'project.trust' | 'project.fetch';

export interface FakeProjectsStore {
  list(): FakeProject[];
  handlers: Pick<FakeHandlers, ProjectHandlerName>;
}

const fail = (...a: Parameters<typeof apiError>): never => {
  throw new ApiFailure(apiError(...a));
};

const baseName = (p: string): string => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;

function registerFake(items: FakeProject[], { path, name }: ApiParsedInput<'project.register'>): ApiOutput<'project.register'> {
  if (/[\\/]src[\\/]?$/i.test(path)) fail('invalid_input', 'fake: not repo root', { reason: 'not_repo_root', details: { repoRoot: path.replace(/[\\/]src[\\/]?$/i, '') } });
  if (/empty/i.test(path)) fail('invalid_input', 'fake: no commits', { reason: 'no_commits' });
  if (items.some((p) => p.path.toLowerCase() === path.toLowerCase())) fail('conflict', 'fake: duplicate', { reason: 'duplicate' });
  const noIdent = /noident/i.test(path);
  const commands: TrustCommand[] = /checks/i.test(path) ? [{ kind: 'check.run', name: 'unit', run: 'pnpm test', file: '.aidev/checks.yaml' }] : [];
  const project = fakeProject({
    id: `01JF${String(items.length + 1).padStart(22, '0')}`,
    name: name ?? baseName(path),
    path,
    createdAt: Date.now(),
    remote: noIdent ? null : 'https://example.test/repo.git',
    identity: noIdent ? null : { name: 'Dev', email: 'dev@example.test' },
    trust: { state: 'untrusted' },
    health: { ...HEALTH_OK, identityMissing: noIdent },
  });
  items.push(project);
  return {
    project,
    warnings: noIdent ? ['identity_missing', 'no_remote'] : [],
    trust: { configSha: commands.length > 0 ? 'd'.repeat(40) : null, files: commands.map((c) => c.file), commands, commandsHash: FAKE_COMMANDS_HASH },
  };
}

export function createFakeProjects(initial: FakeProject[] = defaultFakeProjects()): FakeProjectsStore {
  const items = [...initial];
  const find = (id: string): FakeProject => items.find((x) => x.id === id) ?? fail('not_found', `fake: project ${id}`);
  const patch = (id: string, over: Partial<FakeProject>) => {
    const p = Object.assign(find(id), over);
    return { project: p };
  };
  return {
    list: () => items,
    handlers: {
      'projects.list': () => ({ items: items.map((project) => ({ project, running: 0, waiting: 0 })) }),
      'projects.health': ({ projectId }) => ({
        items: (projectId === undefined ? items : [find(projectId)]).map((p) => ({ projectId: p.id, health: p.health, trust: p.trust })),
      }),
      'project.register': (input) => registerFake(items, input),
      'project.update': ({ projectId, ...over }) => patch(projectId, over),
      'project.trust': ({ projectId, commandsHash }) =>
        commandsHash === FAKE_COMMANDS_HASH ? patch(projectId, { trust: { state: 'trusted' }, health: { ...find(projectId).health, trustRequired: false } }) : fail('conflict', 'fake: stale hash', { reason: 'commands_changed' }),
      'project.fetch': ({ projectId }) => patch(projectId, { lastFetchAt: Date.now(), health: { ...find(projectId).health, fetchStale: false } }),
      'project.remove': ({ projectId }) => {
        items.splice(items.indexOf(find(projectId)), 1);
        return { ok: true };
      },
    },
  };
}
