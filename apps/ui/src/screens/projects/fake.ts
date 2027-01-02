// Dữ liệu giả cho query / command project (F12 §6) trên engine giả. Engine thật: luồng B (T-12-01, T-12-02, T-12-12).
// Quy ước đường dẫn cho `project.register` (để dev / test chạm được mọi nhánh lỗi, AC-12-01, AC-12-31):
//   kết thúc bằng `\src` → không phải gốc repo (gốc = thư mục cha) · chứa `empty` → chưa có commit ·
//   chứa `noident` → thiếu danh tính + không có remote · chứa `checks` → có lệnh check cần tin cậy (R2).
// `changeCommands` mô phỏng lệnh `.aidev/` đổi (AC-12-38 conflict, R2b cần tin cậy lại).
import { ApiFailure, apiError, applyProjectSettingsPatch, DEFAULT_PROJECT_SETTINGS, type Project, type TrustCommand, type TrustInfo } from '@aidev/contracts';
import type { ApiName, ApiOutput, ApiParsedInput } from '@aidev/contracts';

/** Handler engine giả, cùng dạng `FakeHandler` của dev/fake-engine.ts (khai lại để không tạo vòng import). */
type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };

type FakeProject = Project;

export const FAKE_PROJECT_IDS = {
  webShop: '01JF0000000000000000000001',
  api: '01JF0000000000000000000002',
} as const;

const HEALTH_OK = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };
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
    settings: structuredClone(DEFAULT_PROJECT_SETTINGS),
    ...over,
  };
}

export function defaultFakeProjects(): FakeProject[] {
  return [
    fakeProject({ id: FAKE_PROJECT_IDS.webShop, name: 'web-shop', path: 'D:\\repos\\web shop', remote: 'https://example.test/web-shop.git' }),
    fakeProject({ id: FAKE_PROJECT_IDS.api, name: 'api', path: 'D:\\repos\\api' }),
  ];
}

type ProjectHandlerName =
  | 'projects.list'
  | 'projects.health'
  | 'project.register'
  | 'project.update'
  | 'project.remove'
  | 'project.trust'
  | 'project.trustInfo'
  | 'project.fetch'
  | 'project.confirmOrigin';

/** Cấu hình lệnh của một project ở commit cấu hình (F12 R2): lệnh + hai hash mà `project.trust` phải gửi lại. */
interface FakeConfig {
  configSha: string | null;
  commands: TrustCommand[];
  commandsHash: string;
  /** Tập đã tin cậy (để tính `diff`, R2b). */
  trusted?: TrustCommand[];
}

/** Commit gần nhất đổi file trong diff giả. */
export const FAKE_LAST_COMMIT = { sha: 'a1b2c3d4e5f6'.padEnd(40, '0'), author: 'Đồng đội <teammate@example.test>' };

/** Như `trustDiff` của engine: ghép theo (kind, name, file). */
function fakeDiff(trusted: TrustCommand[], commands: TrustCommand[]): NonNullable<TrustInfo['diff']> {
  const key = (c: TrustCommand) => `${c.kind}|${c.name}|${c.file}`;
  const before = new Map(trusted.map((c) => [key(c), c]));
  const after = new Map(commands.map((c) => [key(c), c]));
  const lastCommit = FAKE_LAST_COMMIT;
  return {
    added: [...after.values()].filter((c) => !before.has(key(c))).map((c) => ({ ...c, lastCommit })),
    changed: [...after.values()].flatMap((c) => {
      const b = before.get(key(c));
      return b && (b.run !== c.run || b.env?.join() !== c.env?.join()) ? [{ before: b, after: c, lastCommit }] : [];
    }),
    removed: [...before.values()].filter((c) => !after.has(key(c))).map((c) => ({ ...c, lastCommit })),
  };
}

export interface FakeProjectsStore {
  list(): FakeProject[];
  /** Mô phỏng lệnh trong `.aidev/` đổi (commit cấu hình mới) — AC-12-38: `project.trust` với hash cũ → `conflict`. */
  changeCommands(projectId: string, commands: TrustCommand[]): void;
  handlers: Pick<FakeHandlers, ProjectHandlerName>;
}

const fail = (...a: Parameters<typeof apiError>): never => {
  throw new ApiFailure(apiError(...a));
};

const baseName = (p: string): string => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;

const NO_CONFIG: FakeConfig = { configSha: null, commands: [], commandsHash: FAKE_COMMANDS_HASH };

function checkRegisterPath(items: FakeProject[], path: string): void {
  if (/[\\/]src[\\/]?$/i.test(path)) fail('invalid_input', 'fake: not repo root', { reason: 'not_repo_root', details: { repoRoot: path.replace(/[\\/]src[\\/]?$/i, '') } });
  if (/empty/i.test(path)) fail('invalid_input', 'fake: no commits', { reason: 'no_commits' });
  if (items.some((p) => p.path.toLowerCase() === path.toLowerCase())) fail('conflict', 'fake: duplicate', { reason: 'duplicate' });
}

function registerFake(items: FakeProject[], configs: Map<string, FakeConfig>, { path, name }: ApiParsedInput<'project.register'>): ApiOutput<'project.register'> {
  checkRegisterPath(items, path);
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
  const config: FakeConfig = { configSha: commands.length > 0 ? 'd'.repeat(40) : null, commands, commandsHash: FAKE_COMMANDS_HASH };
  configs.set(project.id, config);
  return { project, warnings: noIdent ? ['identity_missing', 'no_remote'] : [], trust: { ...config, files: [...new Set(commands.map((c) => c.file))] } };
}

export function createFakeProjects(initial: FakeProject[] = defaultFakeProjects()): FakeProjectsStore {
  const items = [...initial];
  const configs = new Map<string, FakeConfig>();
  const find = (id: string): FakeProject => items.find((x) => x.id === id) ?? fail('not_found', `fake: project ${id}`);
  const config = (id: string): FakeConfig => configs.get(find(id).id) ?? NO_CONFIG;
  const patch = (id: string, over: Partial<FakeProject>) => {
    const p = Object.assign(find(id), over);
    return { project: p };
  };
  return {
    list: () => items,
    changeCommands: (projectId, commands) => {
      const prev = config(projectId);
      const commandsHash = prev.commandsHash === 'e'.repeat(64) ? 'f'.repeat(64) : 'e'.repeat(64);
      configs.set(projectId, { configSha: 'e'.repeat(40), commands, commandsHash, trusted: prev.trusted ?? prev.commands });
      // Đã tin cậy mà lệnh đổi → cần tin cậy lại (R2b); chưa tin cậy thì vẫn `untrusted`.
      if (find(projectId).trust.state === 'trusted') patch(projectId, { trust: { state: 'needs_retrust' }, health: { ...find(projectId).health, trustRequired: true } });
    },
    handlers: {
      'projects.list': () => ({ items: items.map((project) => ({ project, running: 0, waiting: 0 })) }),
      'projects.health': ({ projectId }) => ({
        items: (projectId === undefined ? items : [find(projectId)]).map((p) => ({ projectId: p.id, health: p.health, trust: p.trust, ...(p.originToConfirm && { originToConfirm: p.originToConfirm }) })),
      }),
      'project.register': (input) => registerFake(items, configs, input),
      // F10 R5: như engine, chỉ nhận đúng địa chỉ đã hiện.
      'project.confirmOrigin': ({ projectId, fetch, push }) => {
        const now = find(projectId).originToConfirm?.now;
        if (JSON.stringify(now) !== JSON.stringify({ fetch, push })) throw new ApiFailure(apiError('conflict', 'origin đã đổi', { reason: 'origin_changed' }));
        return patch(projectId, { originToConfirm: undefined });
      },
      'project.update': ({ projectId, settings, ...over }) =>
        patch(projectId, { ...over, ...(over.baseBranch !== undefined && { suggestedBase: undefined }), ...(settings ? { settings: applyProjectSettingsPatch(find(projectId).settings, settings) } : {}) }),
      'project.trustInfo': ({ projectId }) => {
        const c = config(projectId);
        const { state } = find(projectId).trust;
        const files = [...new Set(c.commands.map((x) => x.file))];
        const info = { state, configSha: c.configSha, commandsHash: c.commandsHash, files, commands: c.commands };
        return state === 'needs_retrust' ? { ...info, diff: fakeDiff(c.trusted ?? [], c.commands) } : info;
      },
      'project.trust': ({ projectId, configSha, commandsHash }) => {
        const c = config(projectId);
        if (c.commandsHash !== commandsHash || c.configSha !== configSha) fail('conflict', 'fake: commands changed', { reason: 'commands_changed' });
        configs.set(projectId, { ...c, trusted: c.commands });
        return patch(projectId, { trust: { state: 'trusted' }, health: { ...find(projectId).health, trustRequired: false } });
      },
      'project.fetch': ({ projectId }) => patch(projectId, { lastFetchAt: Date.now(), health: { ...find(projectId).health, fetchStale: false } }),
      'project.remove': ({ projectId }) => {
        items.splice(items.indexOf(find(projectId)), 1);
        return { ok: true };
      },
    },
  };
}
