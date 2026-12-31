// `project.proposeChecks`, `project.checkDraft` nối vào engine (F08 R13, R14; T-08-26, T-08-28). Phần dò thử ở `service-project-checks`.
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { type ConfigGitPort, registerProjectHandlers, type RepoRootPort } from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => env.close());

const ROOT = path.resolve('D:/repos/web');
const SHA = 'a'.repeat(40);
const config: ConfigGitPort = {
  read: async () => null, lastCommit: async () => null, teamConfigDiffers: async () => false, uncommitted: async () => [],
  readDoc: async () => ({ sha: SHA, present: false }),
};

async function register(repoRoot?: RepoRootPort): Promise<string> {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(ROOT);
  registerProjectHandlers(env.router, { repo, config, repoRoot });
  return (await env.call('project.register', { path: ROOT })).project.id;
}

it('AC-08-14: đọc đúng repo của project, trả bản mẫu khi không nhận ra gì', async () => {
  const asked: string[][] = [];
  const projectId = await register({ rootFiles: async (...a) => (asked.push(a), ['README.md']), readText: async () => null });
  expect(await env.call('project.proposeChecks', { projectId })).toMatchObject({ configSha: SHA, notes: ['unrecognized'], sources: [] });
  expect(asked).toEqual([[ROOT, SHA]]);
});

it('engine chưa nối đọc file → unsupported; project không có → not_found', async () => {
  const projectId = await register();
  await expect(env.call('project.proposeChecks', { projectId })).rejects.toMatchObject({ error: { code: 'unsupported', reason: 'not_configured' } });
  env.close();
  await register({ rootFiles: async () => [], readText: async () => null });
  await expect(env.call('project.proposeChecks', { projectId: '01JF0000000000000000000000' })).rejects.toMatchObject({ error: { code: 'not_found' } });
});

it('project.checkDraft: đọc nhãn ở đúng repo và commit cấu hình; chưa nối đọc file → unsupported', async () => {
  const yaml = 'schema: aidev/checks@1\nchecks:\n  unit: { run: npm test, timeout: 60 }\n';
  const asked: string[][] = [];
  const read = async (root: string, sha: string, file: string) => (asked.push([root, sha, file]), '{"scripts":{"test":"vitest"}}');
  const projectId = await register({ rootFiles: async () => ['package.json'], readText: read });
  expect(await env.call('project.checkDraft', { projectId, yaml })).toMatchObject({
    errors: [], commands: [{ check: 'unit', field: 'run', command: 'npm test', repoScript: { file: 'package.json', name: 'test', text: 'vitest' } }],
  });
  expect(asked).toEqual([[ROOT, SHA, 'package.json']]);
  env.close();
  const bare = await register();
  await expect(env.call('project.checkDraft', { projectId: bare, yaml })).rejects.toMatchObject({ error: { code: 'unsupported', reason: 'not_configured' } });
});
