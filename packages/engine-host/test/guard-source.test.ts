// T-06-23 (02 §7.3, §3.9b; F12 R17): nguồn guard của snapshot — cấp app đang bật + `.aidev/guards.yaml` hợp bản nhóm.
import type { ConfigDoc, ConfigGitPort } from '@aidev/service-config';
import { describe, expect, it } from 'vitest';
import { sessionGuardSource } from '../src/guards.ts';

const TEAM = 'a'.repeat(40);
const PINNED = 'c'.repeat(40);
const g = (name: string) => ({ name, run: ['node', `${name}.js`], timeout: 5 });
const full = (name: string) => ({ ...g(name), mode: 'persistent' as const });
const doc = (...guards: unknown[]) => ({ schema: 'aidev/guards@1', guards });

function source(local: unknown) {
  const refs: Record<string, { sha: string; data: unknown }> = { 'refs/remotes/origin/main': { sha: TEAM, data: doc(g('team')) }, [PINNED]: { sha: PINNED, data: local } };
  const git: ConfigGitPort = {
    read: async () => null,
    lastCommit: async () => null,
    uncommitted: async () => [],
    teamConfigDiffers: async () => true,
    async readDoc(_root, ref): Promise<ConfigDoc | null> {
      const r = refs[ref];
      if (!r) return null;
      return r.data === undefined ? { sha: r.sha, present: false } : { sha: r.sha, present: true, data: r.data };
    },
  };
  const deps = {
    git,
    project: (id: string) => (id === 'p1' ? { path: '/r', remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: 1 } : undefined),
    appGuards: () => [{ ...full('on'), enabled: true }, { ...full('off'), enabled: false }],
  };
  return (projectId: string | null) => sessionGuardSource(deps, { projectId, entry: {} as never, configAt: PINNED });
}

describe('engine-host — nguồn guard của snapshot (T-06-23)', () => {
  it('INV-04: cấp app đang bật (source app) đứng trước, rồi bản nhóm + commit cấu hình đã chốt (không source = phải tin cậy)', async () => {
    expect(await source(doc(g('local')))('p1')).toEqual([{ ...full('on'), source: 'app' }, full('team'), full('local')]);
    expect(await source(undefined)(null)).toEqual([{ ...full('on'), source: 'app' }]);
  });

  it('guards.yaml sai / project không có → ném, không âm thầm bỏ guard', async () => {
    await expect(source(doc({ name: 'local' }))('p1')).rejects.toMatchObject({ error: { code: 'validation_failed' } });
    await expect(source(undefined)('p2')).rejects.toMatchObject({ error: { code: 'not_found' } });
  });
});
