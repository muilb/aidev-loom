import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROJECT_SETTINGS } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { type ConfigGitPort, type ConfigSnapshot, registerProjectHandlers } from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const ROOT = path.resolve('D:/repos/web');
const TEAM = 'a'.repeat(40);

type Doc = Awaited<ReturnType<ConfigGitPort['readDoc']>>;

/** Fixture đặt theo tên ngắn (`origin/main`, `main`); code phải hỏi ref đầy đủ (`refs/remotes/origin/main`, `refs/heads/main`).
 * Hỏi tên ngắn (bị branch / tag local cùng tên che, review #252) → khoá không bao giờ khớp. */
const keyOf = (ref: string): string =>
  ref === 'HEAD' ? ref : ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : `short:${ref}`;

/** ConfigGitPort giả: `.aidev/project.yaml` theo ref (`origin/main` = bản nhóm, `main` = commit cấu hình khi chưa fetch). */
function fakeConfig() {
  const docs = new Map<string, Doc | Error>();
  const reads: string[] = [];
  const reader: ConfigGitPort = {
    read: async (): Promise<ConfigSnapshot | null> => null,
    lastCommit: async () => null,
    teamConfigDiffers: async () => false,
    uncommitted: async () => [],
    async readDoc(_root, ref) {
      reads.push(ref);
      const d = docs.get(keyOf(ref)) ?? null;
      if (d instanceof Error) throw d;
      return d;
    },
  };
  return { reader, docs, reads };
}

const yaml = (restrict: Record<string, unknown>, schema = 'aidev/project@1'): Doc => ({ sha: TEAM, present: true, data: { schema, restrict } });

/** Đăng ký khi fetch lỗi: commit cấu hình là branch local `main`, bản nhóm vẫn là `origin/main`. */
async function setup(fetchOk = false) {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(ROOT);
  repo.fetchOk = fetchOk;
  const config = fakeConfig();
  registerProjectHandlers(env.router, { repo, config: config.reader });
  const project = (await env.call('project.register', { path: ROOT })).project;
  return { config, project };
}

const settingsOf = async () => (await env.call('projects.list', {})).items[0]?.project.settings;

describe('service-project — khoá giá trị mâu thuẫn ràng buộc nhóm (F12 R2c, AC-12-26; T-12-16)', () => {
  it('AC-12-26: origin/main cấm, branch local xoá file → project.update vẫn từ chối bật Jev / nới readScope / allowUnscopedProviders', async () => {
    const { config, project } = await setup();
    config.docs.set('origin/main', yaml({ decisions: 'deny', min_read_scope: 'worktree', allow_unscoped_providers: false }));
    config.docs.set('main', { sha: 'b'.repeat(40), present: false });
    const n = env.events.length;

    const err = await env.callError('project.update', {
      projectId: project.id,
      name: 'Đổi tên',
      settings: { decisions: { mode: 'on' }, readScope: 'unrestricted', allowUnscopedProviders: true },
    });
    expect(err).toMatchObject({
      code: 'invalid_input',
      reason: 'team_restricted',
      fieldErrors: {
        'settings.decisions.mode': 'team_restricted',
        'settings.readScope': 'team_restricted',
        'settings.allowUnscopedProviders': 'team_restricted',
      },
    });
    for (const settings of [{ decisions: { mode: 'on' as const } }, { readScope: 'unrestricted' as const }, { allowUnscopedProviders: true }]) {
      expect((await env.callError('project.update', { projectId: project.id, settings })).reason).toBe('team_restricted');
    }
    // Không ghi gì: tên cũng không đổi (cả lệnh bị từ chối).
    expect(env.events).toHaveLength(n);
    expect(await settingsOf()).toEqual(DEFAULT_PROJECT_SETTINGS);
    expect((await env.call('projects.list', {})).items[0]?.project.name).toBe('web');

    // Giá trị ràng buộc cho phép vẫn đặt được; khoá khác không bị ảnh hưởng.
    await env.call('project.update', { projectId: project.id, settings: { readScope: 'worktree', namespace: 'mai', decisions: { shadow: true } } });
    expect(await settingsOf()).toMatchObject({ readScope: 'worktree', namespace: 'mai', decisions: { mode: 'off', shadow: true } });
  });

  it('đổi base cùng lệnh: ràng buộc của base mới quyết định, không phải của base cũ', async () => {
    const { config, project } = await setup();
    config.docs.set('origin/release', yaml({ decisions: 'deny' }));
    const input = { projectId: project.id, baseBranch: 'release', settings: { decisions: { mode: 'on' as const } } };
    expect((await env.callError('project.update', input)).fieldErrors).toEqual({ 'settings.decisions.mode': 'team_restricted' });
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ baseBranch: 'main', settings: { decisions: { mode: 'off' } } });

    // Ngược lại: base cũ cấm, base mới (có trên origin) không cấm → được.
    config.docs.clear();
    config.docs.set('origin/main', yaml({ decisions: 'deny' }));
    config.docs.set('origin/release', yaml({}));
    await env.call('project.update', input);
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ baseBranch: 'release', settings: { decisions: { mode: 'on' } } });
  });

  it('project.update không gọi bước so .aidev/ với bản nhóm (khoá không dùng): bước đó lỗi cũng không khoá về mức chặt nhất', async () => {
    const { config, project } = await setup();
    config.docs.set('origin/main', yaml({}));
    config.docs.set('main', { sha: 'b'.repeat(40), present: true, data: { schema: 'aidev/project@1' } });
    let compared = 0;
    config.reader.teamConfigDiffers = async () => {
      compared++;
      throw new Error('git diff-tree lỗi');
    };
    await env.call('project.update', { projectId: project.id, settings: { decisions: { mode: 'on' }, readScope: 'unrestricted' } });
    expect(await settingsOf()).toMatchObject({ decisions: { mode: 'on' }, readScope: 'unrestricted' });
    expect(compared).toBe(0);
  });

  it('đã fetch base mà origin/<base> mất → team_ref_missing + fetchStale; đổi sang branch chỉ có ở local → base mới chưa fetch, không báo ref mất', async () => {
    const { project } = await setup(true);
    const loosen = { decisions: { mode: 'on' as const } };
    const err = await env.callError('project.update', { projectId: project.id, settings: loosen });
    expect(err).toMatchObject({ code: 'invalid_input', reason: 'team_ref_missing', fieldErrors: { 'settings.decisions.mode': 'team_ref_missing' } });
    expect((await env.call('projects.health', { projectId: project.id })).items[0]?.health).toMatchObject({ fetchStale: true, requiresUpdate: false });

    // Lần fetch là của base cũ (`fetchedBase` khác base): branch chỉ có ở local không bị coi là ref nhóm mất; badge base cũ
    // vẫn bật tới khi fetch base mới. Không đọc được bản nhóm nào (`origin/feature`, `origin/main` đều vắng) → không cho nới.
    await env.call('project.update', { projectId: project.id, baseBranch: 'feature' });
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ baseBranch: 'feature', health: { fetchStale: true } });
    expect((await env.call('projects.health', { projectId: project.id })).items[0]?.health).toMatchObject({ fetchStale: true, requiresUpdate: false });
    expect((await env.callError('project.update', { projectId: project.id, settings: loosen })).reason).toBe('team_ref_missing');
    expect(await settingsOf()).toMatchObject({ decisions: { mode: 'off' } });

    // Fetch được base mới mà `origin/feature` vẫn không có → lúc này mới là ref nhóm mất.
    await env.call('project.fetch', { projectId: project.id });
    const again = await env.callError('project.update', { projectId: project.id, settings: { readScope: 'unrestricted' } });
    expect(again).toMatchObject({ reason: 'team_ref_missing', fieldErrors: { 'settings.readScope': 'team_ref_missing' } });
  });

  it('AC-12-26 / F12 R2c (review #216): đổi base sang branch chưa có trên origin kèm nới cài đặt → vẫn theo bản nhóm origin/<base đã fetch>', async () => {
    const { config, project } = await setup(true);
    config.docs.set('origin/main', yaml({ decisions: 'deny' }));
    const loosen = { decisions: { mode: 'on' as const } };
    // 1) Đổi base sang branch chưa có trên origin (hay tên không tồn tại) cùng lúc bật Jev → từ chối, không ghi gì.
    for (const baseBranch of ['feature', 'khong-co-branch-nay']) {
      const err = await env.callError('project.update', { projectId: project.id, baseBranch, settings: loosen });
      expect(err).toMatchObject({ code: 'invalid_input', reason: 'team_restricted', fieldErrors: { 'settings.decisions.mode': 'team_restricted' } });
    }
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ baseBranch: 'main', settings: { decisions: { mode: 'off' } } });
    // Tách hai lệnh: đổi base trước, nới sau → vẫn từ chối.
    await env.call('project.update', { projectId: project.id, baseBranch: 'feature' });
    expect((await env.callError('project.update', { projectId: project.id, settings: loosen })).reason).toBe('team_restricted');
    // 2) Đổi base về main (không gửi settings) → 3) project ở main không mang giá trị trái nhóm.
    await env.call('project.update', { projectId: project.id, baseBranch: 'main' });
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ baseBranch: 'main', settings: { decisions: { mode: 'off' } } });

    // Bản nhóm đã fetch không cấm → base mới chưa có trên origin vẫn nới được (không khoá oan).
    config.docs.set('origin/main', yaml({}));
    await env.call('project.update', { projectId: project.id, baseBranch: 'feature', settings: loosen });
    expect(await settingsOf()).toMatchObject({ decisions: { mode: 'on' } });
  });

  it('AC-12-26 / F12 R2c (review #216): chưa fetch được lần nào, đổi base sang branch chưa có trên origin kèm nới → theo bản nhóm của base đang dùng', async () => {
    const { config, project } = await setup(false);
    config.docs.set('origin/main', yaml({ decisions: 'deny' }));
    const err = await env.callError('project.update', { projectId: project.id, baseBranch: 'feature', settings: { decisions: { mode: 'on' } } });
    expect(err).toMatchObject({ code: 'invalid_input', reason: 'team_restricted' });
    // Base mới có trên origin thì base mới quyết định (như trước).
    config.docs.set('origin/release', yaml({}));
    await env.call('project.update', { projectId: project.id, baseBranch: 'release', settings: { decisions: { mode: 'on' } } });
    expect(await settingsOf()).toMatchObject({ decisions: { mode: 'on' } });
  });

  it('AC-12-26 / F12 R2c (review #252): chưa fetch được lần nào, TÁCH lệnh đổi base rồi nới, branch local xoá file → vẫn theo bản nhóm origin/HEAD', async () => {
    const { config, project } = await setup(false);
    // Clone có origin/main (branch mặc định, origin/HEAD trỏ tới) cấm; branch local `feature` xoá file.
    config.docs.set('origin/main', yaml({ decisions: 'deny' }));
    config.docs.set('origin/HEAD', yaml({ decisions: 'deny' }));
    config.docs.set('feature', { sha: 'b'.repeat(40), present: false });
    const loosen = { decisions: { mode: 'on' as const } };
    // 1) Đổi base riêng một lệnh.
    await env.call('project.update', { projectId: project.id, baseBranch: 'feature' });
    // 2) Lệnh sau nới → từ chối, không ghi.
    const err = await env.callError('project.update', { projectId: project.id, settings: loosen });
    expect(err).toMatchObject({ code: 'invalid_input', reason: 'team_restricted', fieldErrors: { 'settings.decisions.mode': 'team_restricted' } });
    // 3) Đổi về main → main không mang giá trị trái nhóm.
    await env.call('project.update', { projectId: project.id, baseBranch: 'main' });
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ baseBranch: 'main', settings: { decisions: { mode: 'off' } } });
    // Remote không có origin/HEAD (hay bản nhóm nào) → như trước: không có bản nhóm thì không khoá.
    config.docs.delete('origin/HEAD');
    config.docs.delete('origin/main');
    await env.call('project.update', { projectId: project.id, baseBranch: 'feature', settings: loosen });
    expect(await settingsOf()).toMatchObject({ decisions: { mode: 'on' } });
  });

  it('R2c chọn provider: restrict.providers [claude] → ghi đè chuỗi có codex bị từ chối theo vai trò; claude / bỏ ghi đè được', async () => {
    const { config, project } = await setup();
    config.docs.set('origin/main', yaml({ providers: ['claude'] }));
    const codex = { chain: [{ provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'gpt-5' }] };
    const err = await env.callError('project.update', { projectId: project.id, settings: { agents: { roles: { implementer: codex } } } });
    expect(err).toMatchObject({ code: 'invalid_input', reason: 'team_restricted', fieldErrors: { 'settings.agents.roles.implementer': 'team_restricted' } });
    expect(await settingsOf()).toMatchObject({ agents: { roles: {} } });

    const claude = { chain: [{ provider: 'claude', model: 'opus' }] };
    await env.call('project.update', { projectId: project.id, settings: { agents: { roles: { reviewer: claude } } } });
    // Không đọc được file nhóm → không đổi được chuỗi nào (không biết provider nào được phép); bỏ ghi đè vẫn được.
    config.docs.set('origin/main', yaml({}, 'aidev/project@2'));
    expect((await env.callError('project.update', { projectId: project.id, settings: { agents: { roles: { planner: claude } } } })).fieldErrors)
      .toEqual({ 'settings.agents.roles.planner': 'team_config_invalid' });
    await env.call('project.update', { projectId: project.id, settings: { agents: { roles: { reviewer: null } }, namespace: 'mai' } });
    expect(await settingsOf()).toMatchObject({ namespace: 'mai', agents: { roles: {} } });
  });

  it('ràng buộc chỉ ở commit cấu hình (local siết thêm) cũng khoá; không có file → không khoá', async () => {
    const { config, project } = await setup();
    config.docs.set('main', { sha: 'c'.repeat(40), present: true, data: { schema: 'aidev/project@1', restrict: { decisions: 'deny' } } });
    expect((await env.callError('project.update', { projectId: project.id, settings: { decisions: { mode: 'on' } } })).fieldErrors)
      .toEqual({ 'settings.decisions.mode': 'team_restricted' });
    await env.call('project.update', { projectId: project.id, settings: { readScope: 'unrestricted' } });
    config.docs.clear();
    await env.call('project.update', { projectId: project.id, settings: { decisions: { mode: 'on' } } });
    expect(await settingsOf()).toMatchObject({ readScope: 'unrestricted', decisions: { mode: 'on' } });
  });

  it('giá trị mâu thuẫn đã lưu trước khi có file nhóm: không chặn thay đổi khác, tắt được, bật lại thì bị từ chối', async () => {
    const { config, project } = await setup();
    await env.call('project.update', { projectId: project.id, settings: { decisions: { mode: 'on' }, allowUnscopedProviders: true } });
    config.docs.set('origin/main', yaml({ decisions: 'deny', allow_unscoped_providers: false }));
    await env.call('project.update', { projectId: project.id, settings: { namespace: 'mai' } });
    await env.call('project.update', { projectId: project.id, settings: { decisions: { mode: 'off' } } });
    expect(await settingsOf()).toMatchObject({ namespace: 'mai', decisions: { mode: 'off' }, allowUnscopedProviders: true });
    expect((await env.callError('project.update', { projectId: project.id, settings: { decisions: { mode: 'on' } } })).reason).toBe('team_restricted');
  });

  it('02 §3.9b: file nhóm major lạ / sai schema / git lỗi → từ chối mọi thay đổi theo hướng nới (team_config_invalid), siết vẫn được', async () => {
    const { config, project } = await setup();
    await env.call('project.update', { projectId: project.id, settings: { allowUnscopedProviders: true } });
    const bad: (Doc | Error)[] = [
      yaml({}, 'aidev/project@2'),
      { sha: TEAM, present: true, data: { schema: 'aidev/project@1', restrict: { decisions: 'maybe' } } },
      new Error('git cat-file lỗi'),
    ];
    for (const doc of bad) {
      config.docs.set('origin/main', doc);
      const err = await env.callError('project.update', { projectId: project.id, settings: { decisions: { mode: 'on' }, readScope: 'unrestricted' } });
      expect(err).toMatchObject({
        code: 'invalid_input',
        reason: 'team_config_invalid',
        fieldErrors: { 'settings.decisions.mode': 'team_config_invalid', 'settings.readScope': 'team_config_invalid' },
      });
      // Không đổi khoá bị ràng buộc → không cần đọc được file.
      await env.call('project.update', { projectId: project.id, settings: { namespace: 'mai' } });
    }
    // Siết (tắt cờ) không bị chặn dù không đọc được file.
    await env.call('project.update', { projectId: project.id, settings: { allowUnscopedProviders: false, readScope: 'worktree' } });
    expect(await settingsOf()).toMatchObject({ allowUnscopedProviders: false, readScope: 'worktree', decisions: { mode: 'off' } });
  });
});

/** Cổng chờ: lời gọi async dừng ở đây tới khi test cho chạy tiếp. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => {
    open = r;
  });
  let reached!: () => void;
  const waiting = new Promise<void>((r) => {
    reached = r;
  });
  return { open, waiting, async pass() {
    reached();
    await opened;
  } };
}

describe('service-project — bước async không ghi đè thay đổi xen giữa (T-12-16)', () => {
  function setupRace() {
    env = kernelEnv();
    const repo = fakeRepo();
    repo.add(ROOT);
    const snap = (sha: string, run: string): ConfigSnapshot => ({
      configSha: sha, files: ['.aidev/checks.yaml'], documents: [{ path: '.aidev/checks.yaml', data: { checks: { unit: { run } } } }],
    });
    const state = { snap: snap('a'.repeat(40), 'pnpm test'), readGate: null as ReturnType<typeof gate> | null };
    const config: ConfigGitPort = {
      async read() {
        const g = state.readGate;
        if (g) {
          state.readGate = null;
          await g.pass();
        }
        return state.snap;
      },
      lastCommit: async () => null,
      readDoc: async () => null,
      teamConfigDiffers: async () => false,
      uncommitted: async () => [],
    };
    registerProjectHandlers(env.router, { repo, config });
    return { repo, state, snap };
  }

  /** `repo.identity` dừng ở cổng một lần. */
  function holdIdentity(repo: ReturnType<typeof fakeRepo>) {
    const g = gate();
    const real = repo.identity.bind(repo);
    repo.identity = async () => {
      repo.identity = real;
      await g.pass();
      return { name: 'Mai', email: 'mai@example.invalid' };
    };
    return g;
  }

  it('project.fetch: project.update chạy lúc đang chờ git → cấu hình mới còn, lastFetchAt / danh tính của fetch cũng còn', async () => {
    const { repo } = setupRace();
    const { project } = await env.call('project.register', { path: ROOT });
    const g = holdIdentity(repo);
    const fetching = env.call('project.fetch', { projectId: project.id });
    await g.waiting;
    await env.call('project.update', { projectId: project.id, name: 'Cửa hàng', settings: { namespace: 'mai', readScope: 'worktree' } });
    g.open();
    const out = (await fetching).project;
    for (const p of [out, (await env.call('projects.list', {})).items[0]?.project]) {
      expect(p).toMatchObject({ name: 'Cửa hàng', settings: { namespace: 'mai', readScope: 'worktree' }, identity: { name: 'Mai' } });
    }
  });

  it('đọc lại commit cấu hình (project.trustInfo): cấu hình và tin cậy cấp xen giữa không bị bản cũ ghi đè', async () => {
    const { state, snap } = setupRace();
    const { project, trust } = await env.call('project.register', { path: ROOT });
    state.snap = snap('b'.repeat(40), 'pnpm test:all');
    const g = gate();
    state.readGate = g;
    const reading = env.call('project.trustInfo', { projectId: project.id });
    await g.waiting;
    await env.call('project.update', { projectId: project.id, settings: { namespace: 'mai' } });
    g.open();
    const info = await reading;
    expect(info.configSha).toBe('b'.repeat(40));
    expect(trust.configSha).toBe('a'.repeat(40));
    expect((await env.call('projects.list', {})).items[0]?.project.settings.namespace).toBe('mai');

    // Tin cậy cấp trong lúc một lần đọc khác đang chờ git: lần đọc đó không xoá tin cậy.
    const g2 = gate();
    state.readGate = g2;
    const again = env.call('project.trustInfo', { projectId: project.id });
    await g2.waiting;
    await env.call('project.trust', { projectId: project.id, configSha: info.configSha, commandsHash: info.commandsHash });
    g2.open();
    expect((await again).state).toBe('trusted');
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ trust: { state: 'trusted' }, settings: { namespace: 'mai' } });
  });

  it('projects.health: danh tính đổi lúc project.update chạy xen giữa → cả hai được lưu', async () => {
    const { repo } = setupRace();
    const { project } = await env.call('project.register', { path: ROOT });
    const g = holdIdentity(repo);
    const health = env.call('projects.health', { projectId: project.id });
    await g.waiting;
    await env.call('project.update', { projectId: project.id, settings: { namespace: 'mai' } });
    g.open();
    await health;
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ identity: { name: 'Mai' }, settings: { namespace: 'mai' } });
  });

  it('project.register hai lần song song cùng thư mục → một lần thành công, lần kia duplicate, chỉ một dòng', async () => {
    const { repo } = setupRace();
    // Dừng lần đăng ký đầu ở bước fetch (sau lần kiểm trùng đầu), lần thứ hai chạy trọn trong lúc đó.
    const real = repo.fetchBranch.bind(repo);
    const g = gate();
    let first = true;
    repo.fetchBranch = async (root, branch) => {
      if (first) {
        first = false;
        await g.pass();
      }
      return real(root, branch);
    };
    const a = env.call('project.register', { path: ROOT });
    await g.waiting;
    const b = await env.call('project.register', { path: ROOT });
    g.open();
    const err = await a.then(() => null, (e: unknown) => e);
    expect(err).toMatchObject({ error: { code: 'conflict', reason: 'duplicate', details: { projectId: b.project.id } } });
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM projects').get<{ n: number }>()?.n).toBe(1);
  });
});

describe('service-project — tên branch base (review #261)', () => {
  it('project.update: base là biểu thức git (~1, ^, @{…}, .., bắt đầu bằng -) → invalid_input invalid_branch_name, không đọc git, không ghi gì', async () => {
    const { config, project } = await setup(true);
    config.docs.set('origin/main', yaml({ decisions: 'deny' }));
    // Ref `origin/main~1` (commit cha) không có file nhóm: nếu ghép tên vào ref thì không còn ràng buộc → nới được.
    const loosen = { decisions: { mode: 'on' as const } };
    const n = env.events.length;
    for (const baseBranch of ['main~1', 'main~', 'main^', 'main^1', 'main@{1}', '@{-1}', 'main..x', '-x', '--upload-pack=x', 'a b']) {
      for (const settings of [undefined, loosen]) {
        config.reads.length = 0;
        const err = await env.callError('project.update', { projectId: project.id, baseBranch, ...(settings ? { settings } : {}) });
        expect(err).toMatchObject({ code: 'invalid_input', reason: 'invalid_branch_name', fieldErrors: { baseBranch: 'invalid_branch_name' } });
        expect(config.reads).toEqual([]);
      }
    }
    expect(env.events).toHaveLength(n);
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ baseBranch: 'main', settings: { decisions: { mode: 'off' } } });
    // Tên hợp lệ vẫn đổi được.
    await env.call('project.update', { projectId: project.id, baseBranch: 'release/1.2' });
    expect((await env.call('projects.list', {})).items[0]?.project.baseBranch).toBe('release/1.2');
  });
});
