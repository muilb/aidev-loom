// T-10-08 (02 §3.9, §3.10; F10 R1): snapshot của session có base đã chốt đọc ràng buộc / policy của commit cấu hình ở
// đúng `configAt` (= `workspace_pin_json.baseSha`), cùng commit mà cổng tạo session đã kiểm, không đọc lại ref hiện tại.
import { DEFAULT_POLICY } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type ConfigDoc, type ConfigGitPort, sessionConfigSources } from '../src/index.ts';

const TEAM = 'a'.repeat(40);
const PINNED = 'c'.repeat(40);

/** Git giả: tài liệu theo ref; ghi lại `ref file` của mỗi lần đọc. */
function fakeGit(refs: Record<string, { sha: string; docs: Record<string, unknown> }>, reads: string[]): ConfigGitPort {
  const key = (ref: string) => (ref.startsWith('refs/remotes/') ? ref.slice(13) : ref.startsWith('refs/heads/') ? ref.slice(11) : ref);
  return {
    read: async () => null,
    lastCommit: async () => null,
    uncommitted: async () => [],
    teamConfigDiffers: async () => true,
    async readDoc(_root, ref, file): Promise<ConfigDoc | null> {
      reads.push(`${key(ref)} ${file}`);
      const r = refs[key(ref)];
      if (!r) return null;
      return file in r.docs ? { sha: r.sha, present: true, data: r.docs[file] } : { sha: r.sha, present: false };
    },
  };
}

describe('service-config — snapshot đọc ở commit cấu hình đã chốt (T-10-08)', () => {
  const project = { path: '/r', remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: 1 };
  const reads: string[] = [];
  const git = fakeGit({
    // `origin/main` đã tiến sau khi chốt base: bản nhóm đọc ở đây, commit cấu hình thì không.
    'origin/main': { sha: TEAM, docs: { '.aidev/policy.yaml': { schema: 'aidev/policy@1', protected_paths: ['infra/**'] } } },
    [PINNED]: { sha: PINNED, docs: { '.aidev/policy.yaml': { schema: 'aidev/policy@1', protected_paths: ['pinned/**'] } } },
  }, reads);
  const src = sessionConfigSources({ git, project: () => project, trustedCommands: () => [] });

  it('AC-10-15: configAt → ràng buộc và policy của commit cấu hình đọc ở configAt; bản nhóm vẫn ở origin/<base>', async () => {
    await src.team.constraints('p1', PINNED);
    expect(reads.filter((r) => r.endsWith('project.yaml')).sort()).toEqual([`${PINNED} .aidev/project.yaml`, 'origin/main .aidev/project.yaml'].sort());
    reads.length = 0;
    const policy = (await src.policySlot.build({ projectId: 'p1', entry: {} as never, configAt: PINNED })) as { protected_paths: string[] };
    expect(policy.protected_paths).toEqual([...DEFAULT_POLICY.protected_paths, 'infra/**', 'pinned/**']);
    expect(reads.sort()).toEqual([`${PINNED} .aidev/policy.yaml`, 'origin/main .aidev/policy.yaml'].sort());
  });

  it('F10 R6b, INV-04: khe `pr` lấy nguyên khối ở configAt, không hợp với bản nhóm; không khai hoặc không project → khe trống; sai schema → không tạo session', async () => {
    const doc = (pr?: unknown) => ({ '.aidev/project.yaml': { schema: 'aidev/project@1', ...(pr === undefined ? {} : { pr }) } });
    const slot = (own: Record<string, unknown>) =>
      sessionConfigSources({ git: fakeGit({ 'origin/main': { sha: TEAM, docs: doc({ host: 'gitlab' }) }, [PINNED]: { sha: PINNED, docs: own } }, []), project: () => project, trustedCommands: () => [] }).prSlot;
    const at = (own: Record<string, unknown>, projectId: string | null = 'p1') => slot(own).build({ projectId, entry: {} as never, configAt: PINNED });
    const pr = { host: 'other', new_url: '{web}/new?from={branch}' };
    expect(await at(doc(pr))).toEqual(pr);
    expect(await at(doc())).toBeNull();
    expect(await at({})).toBeNull();
    expect(await at(doc(pr), null)).toBeNull();
    await expect(at(doc({ host: 'other', new_url: 'http://x' }))).rejects.toMatchObject({ error: { code: 'validation_failed' } });
  });

  it('không có configAt (session không có base đã chốt) → commit cấu hình như ngoài session (origin/<base> đã fetch)', async () => {
    reads.length = 0;
    const policy = (await src.policySlot.build({ projectId: 'p1', entry: {} as never })) as { protected_paths: string[] };
    expect(policy.protected_paths).toEqual([...DEFAULT_POLICY.protected_paths, 'infra/**']);
    expect(reads).not.toContain(`${PINNED} .aidev/policy.yaml`);
    reads.length = 0;
    await src.team.constraints('p1');
    expect(reads.every((r) => r.startsWith('origin/main '))).toBe(true);
  });
});
