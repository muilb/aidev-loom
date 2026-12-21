// T-06-49: phạm vi đọc hiệu lực (F12 R15, R2c; 02 §7.3, §12.1) — project ghi đè > app, siết theo nhóm, lỗi → phía chặt.
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { type ConfigGitPort, createProjectReadScope, registerProjectHandlers } from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const ROOT = path.resolve('D:/repos/web');
const DOCS = path.resolve('D:/docs');
type Doc = Awaited<ReturnType<ConfigGitPort['readDoc']>>;
const yaml = (restrict: Record<string, unknown>): Doc => ({ sha: 'a'.repeat(40), present: true, data: { schema: 'aidev/project@1', restrict } });

async function setup(fetchOk = true) {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(ROOT);
  repo.fetchOk = fetchOk;
  /** Kết quả đọc `.aidev/project.yaml`, chạy mỗi lần đọc. */
  const state: { app: 'worktree' | 'unrestricted'; doc: () => Doc; reads: number } = { app: 'unrestricted', doc: () => yaml({}), reads: 0 };
  const config = {
    read: async () => null, lastCommit: async () => null, teamConfigDiffers: async () => false, uncommitted: async () => [],
    readDoc: async () => (state.reads++, state.doc()),
  } as ConfigGitPort;
  registerProjectHandlers(env.router, { repo, config });
  const { project } = await env.call('project.register', { path: ROOT });
  const scope = createProjectReadScope({ db: env.db, config, app: () => state.app });
  const update = (settings: Record<string, unknown>) => env.call('project.update', { projectId: project.id, settings });
  return { state, scope, update, config, id: project.id };
}

describe('service-project — phạm vi đọc hiệu lực (T-06-49)', () => {
  it('F12 R15: project ghi đè thắng app theo cả hai chiều; null = theo app; không project = app; project không còn = worktree', async () => {
    const { state, scope, update, id } = await setup();
    expect((await scope(id)).readScope).toBe('unrestricted');
    expect(await scope(null)).toEqual({ readScope: 'unrestricted', readAllow: [] });
    await update({ readScope: 'worktree', readAllow: [DOCS] });
    expect(await scope(id)).toEqual({ readScope: 'worktree', readAllow: [DOCS] });
    state.app = 'worktree';
    await update({ readScope: 'unrestricted' });
    expect((await scope(id)).readScope).toBe('unrestricted');
    await env.call('project.remove', { projectId: id });
    state.app = 'unrestricted';
    expect(await scope(id)).toEqual({ readScope: 'worktree', readAllow: [] });
  });

  it('02 §12.1, §3.9b: min_read_scope, đọc lỗi, file sai, mất bản nhóm, chưa nối git → worktree; readAllow giữ nguyên', async () => {
    const { state, scope, update, id } = await setup();
    await update({ readAllow: [DOCS] });
    const docs: [string, () => Doc][] = [
      ['min_read_scope', () => yaml({ min_read_scope: 'worktree' })],
      ['git lỗi', () => { throw new Error('git'); }],
      ['sai schema', () => yaml({ khong_co: 1 })],
      ['origin/<base> mất sau khi đã fetch', () => null],
    ];
    for (const [name, doc] of docs) {
      state.doc = doc;
      expect(await scope(id), name).toEqual({ readScope: 'worktree', readAllow: [DOCS] });
    }
    state.doc = () => yaml({ providers: ['claude'] });
    expect((await scope(id)).readScope).toBe('unrestricted');
    expect((await createProjectReadScope({ db: env.db, app: () => 'unrestricted' })(id)).readScope).toBe('worktree');
  });

  it('cài đặt bị siết trong lúc đang đọc git → dùng giá trị mới; đã là worktree thì không đọc git', async () => {
    const { state, scope, id } = await setup();
    state.doc = () => {
      state.app = 'worktree';
      return yaml({});
    };
    expect((await scope(id)).readScope).toBe('worktree');
    state.reads = 0;
    expect((await scope(id)).readScope).toBe('worktree');
    expect(state.reads).toBe(0);
  });
});
