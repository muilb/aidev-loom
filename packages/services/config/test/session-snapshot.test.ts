import { describe, expect, it } from 'vitest';
import { ApiFailure, DEFAULT_POLICY } from '@aidev/contracts';
import { type ConfigDoc, type ConfigGitPort, extractCommands, sessionConfigSources } from '../src/index.ts';

const TEAM = 'a'.repeat(40);
const trusted = extractCommands([{ path: '.aidev/checks.yaml', data: { checks: { unit: { run: 'npm test' } } } }]);

function fakeGit(refs: Record<string, { sha: string; docs: Record<string, unknown> }>): ConfigGitPort {
  const key = (ref: string) => (ref.startsWith('refs/remotes/') ? ref.slice(13) : ref.startsWith('refs/heads/') ? ref.slice(11) : ref);
  return {
    read: async () => null,
    lastCommit: async () => null,
    uncommitted: async () => [],
    teamConfigDiffers: async () => true,
    async readDoc(_root, ref, file): Promise<ConfigDoc | null> {
      const r = refs[key(ref)];
      if (!r) return null;
      return file in r.docs ? { sha: r.sha, present: true, data: r.docs[file] } : { sha: r.sha, present: false };
    },
  };
}

describe('service-config — phần snapshot của session (02 §3.10, INV-04; T-08-12)', () => {
  const project = { path: '/r', remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: 1 };
  const git = fakeGit({
    'origin/main': {
      sha: TEAM,
      docs: {
        '.aidev/project.yaml': { schema: 'aidev/project@1', restrict: { decisions: 'deny' } },
        '.aidev/policy.yaml': { schema: 'aidev/policy@1', protected_paths: ['infra/**'] },
      },
    },
  });
  const src = sessionConfigSources({ git, project: (id) => (id === 'p1' ? project : undefined), trustedCommands: (id) => (id === 'p1' ? trusted : null) });

  it('INV-04, AC-12-26: ràng buộc nhóm đã áp + teamConfigSha, policy đã hợp, tập lệnh đã tin cậy', async () => {
    expect(await src.team.constraints('p1')).toEqual({
      requires: null, restrict: { decisions: 'deny' }, source: { decisions: 'team' }, teamConfigSha: TEAM,
    });
    const policy = (await src.policySlot.build({ projectId: 'p1', entry: {} as never })) as { protected_paths: string[] };
    expect(policy.protected_paths).toEqual([...DEFAULT_POLICY.protected_paths, 'infra/**']);
    expect(await src.policySlot.build({ projectId: null, entry: {} as never })).toEqual(DEFAULT_POLICY);
    expect(await src.trustedCommands('p1')).toBe(trusted);
  });

  it('02 §3.9b: file ràng buộc major lạ / sai schema → ném ApiFailure (không tạo session), project không có → not_found', async () => {
    const bad = fakeGit({ 'origin/main': { sha: TEAM, docs: { '.aidev/project.yaml': { schema: 'aidev/project@9' }, '.aidev/policy.yaml': { schema: 'aidev/policy@1', x: 1 } } } });
    const s = sessionConfigSources({ git: bad, project: () => project, trustedCommands: () => [] });
    const e1 = await s.team.constraints('p1').catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(ApiFailure);
    expect((e1 as ApiFailure).error).toMatchObject({ code: 'validation_failed', reason: 'requires_unmet' });
    const next = fakeGit({ 'origin/main': { sha: TEAM, docs: { '.aidev/project.yaml': { schema: 'aidev/project@1', requires: '>=99.0', bogus: 1 } } } });
    const e3 = await sessionConfigSources({ git: next, project: () => project, trustedCommands: () => [], appVersion: '2.1.0' }).team.constraints('p1').catch((e: unknown) => e);
    expect((e3 as ApiFailure).error).toMatchObject({ code: 'validation_failed', reason: 'requires_unmet' });
    const e2 = await s.policySlot.build({ projectId: 'p1', entry: {} as never }).catch((e: unknown) => e);
    expect((e2 as ApiFailure).error.code).toBe('validation_failed');
    await expect(src.team.constraints('nope')).rejects.toMatchObject({ error: { code: 'not_found' } });
    await expect(src.trustedCommands('nope')).rejects.toMatchObject({ error: { code: 'not_found' } });
    await expect(src.policySlot.build({ projectId: 'nope', entry: {} as never })).rejects.toMatchObject({ error: { code: 'not_found' } });
  });
});
