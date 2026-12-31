import { ApiFailure } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { CHECKS_YAML, type ConfigDoc, type ConfigGitPort, parseChecks, readChecks } from '@aidev/service-config';
import { projectChecks, workflowChecksErrors } from '../src/index.ts';

const TEAM = 'a'.repeat(40);
const LOCAL = 'b'.repeat(40);
const project = { path: '/r', remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: null };

/** Fixture đặt theo tên ngắn (`origin/main`, `main`); code phải hỏi ref đầy đủ (`refs/remotes/origin/main`, `refs/heads/main`). */
const keyOf = (ref: string): string =>
  ref === 'HEAD' ? ref : ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : `short:${ref}`;

/** Git giả: ref → {sha, file → data}; ghi lại các lần đọc. */
function fakeGit(refs: Record<string, { sha: string; docs: Record<string, unknown> }>, reads: string[] = []): ConfigGitPort {
  return {
    read: async () => null,
    lastCommit: async () => null,
    teamConfigDiffers: async () => false,
    uncommitted: async () => [],
    async readDoc(_root, ref, file): Promise<ConfigDoc | null> {
      reads.push(`${ref}:${file}`);
      const r = refs[keyOf(ref)];
      if (!r) return null;
      return file in r.docs ? { sha: r.sha, present: true, data: r.docs[file] } : { sha: r.sha, present: false };
    },
  };
}

const checksFile = {
  schema: 'aidev/checks@1',
  checks: {
    lint: { run: 'npm run lint', timeout: 300 },
    unit: { run: 'npm test', setup: 'npm ci', timeout: 900, exclusive: true, continue_on_fail: true, retry_on_flaky: 2 },
    e2e: { run: 'npm run e2e', timeout: 1800, exclusive: 'browser' },
  },
  shared_cache: { npm_config_cache: 'npm' },
  cache_dirs: ['node_modules/.cache'],
};

describe('service-project-checks — .aidev/checks.yaml + project.checks (F08 §6, 02 §3.9b; T-08-06)', () => {
  it('đọc ở commit cấu hình, KHÔNG đọc bản nhóm (loại chức năng); thứ tự khai báo; exclusive true → default', async () => {
    const reads: string[] = [];
    const git = fakeGit({ 'origin/main': { sha: TEAM, docs: {} }, main: { sha: LOCAL, docs: { [CHECKS_YAML]: checksFile } } }, reads);
    const out = await projectChecks({ git, project: () => project }, 'p1');
    expect(reads).toEqual(['refs/heads/main:.aidev/checks.yaml']);
    expect(out).toEqual({
      configSha: LOCAL,
      problem: null,
      message: null,
      checks: [
        { name: 'lint', run: 'npm run lint', timeoutSec: 300, continueOnFail: false, retryOnFlaky: 0 },
        { name: 'unit', run: 'npm test', setup: 'npm ci', timeoutSec: 900, exclusive: 'default', continueOnFail: true, retryOnFlaky: 2 },
        { name: 'e2e', run: 'npm run e2e', timeoutSec: 1800, exclusive: 'browser', continueOnFail: false, retryOnFlaky: 0 },
      ],
      sharedCache: { npm_config_cache: 'npm' },
      cacheDirs: ['node_modules/.cache'],
    });
  });

  it('không có file → missing; ref cấu hình không có → configSha null', async () => {
    const out = await projectChecks({ git: fakeGit({ main: { sha: LOCAL, docs: {} } }), project: () => project }, 'p1');
    expect(out).toMatchObject({ configSha: LOCAL, problem: 'missing', checks: [], sharedCache: {}, cacheDirs: [] });
    // T-08-13: câu lý do của `problem` cho tab Checks (trường nào sai).
    expect(out.message).toBe('Không có .aidev/checks.yaml ở commit cấu hình');
    const bad = { main: { sha: LOCAL, docs: { [CHECKS_YAML]: { schema: 'aidev/checks@1', checks: { lint: { run: 'x' } } } } } };
    expect((await projectChecks({ git: fakeGit(bad), project: () => project }, 'p1'))).toMatchObject({ problem: 'invalid', message: expect.stringContaining('checks.lint.timeout') });
    expect(await readChecks(fakeGit({}), project)).toMatchObject({ configSha: null, problem: 'missing', file: null });
  });

  it('major lạ → unsupported_major, bỏ qua file (loại chức năng, 02 §3.9b); trường lạ / YAML hỏng / sai schema → invalid', () => {
    const doc = (data: unknown): ConfigDoc => ({ sha: LOCAL, present: true, data });
    expect(parseChecks(doc({ ...checksFile, schema: 'aidev/checks@2' }))).toMatchObject({ problem: 'unsupported_major', message: 'Cần aidev hỗ trợ checks@2', file: null });
    expect(parseChecks(doc({ ...checksFile, extra: 1 }))).toMatchObject({ problem: 'invalid', file: null });
    expect(parseChecks(doc(undefined))).toMatchObject({ problem: 'invalid', message: 'YAML không đọc được' });
    expect(parseChecks(doc({ ...checksFile, schema: 'aidev/policy@1' }))).toMatchObject({ problem: 'invalid' });
    expect(parseChecks(doc({ schema: 'aidev/checks@1', checks: { lint: { run: 'x' } } })).message).toContain('checks.lint.timeout');
  });

  it('project không có → not_found', async () => {
    await expect(projectChecks({ git: fakeGit({}), project: () => undefined }, 'x')).rejects.toBeInstanceOf(ApiFailure);
  });
});

describe('service-project-checks — F08 R6: workflow có bước check (T-08-06)', () => {
  const steps = [
    { uses: 'agent', with: { role: 'builder' } },
    { uses: 'check', with: { checks: ['lint', 'typo', 'unit'] } },
    { uses: 'check', with: { checks: ['nope'] } },
  ];
  const ok = parseChecks({ sha: LOCAL, present: true, data: checksFile });

  it('tên không có trong checks.yaml → lỗi theo đúng vị trí', () => {
    expect(workflowChecksErrors(ok, steps)).toEqual({ 'steps.1.with.checks.1': 'check_unknown: typo', 'steps.2.with.checks.0': 'check_unknown: nope' });
    expect(workflowChecksErrors(ok, [{ uses: 'check', with: { checks: ['lint', 'e2e'] } }])).toEqual({});
  });

  it('thiếu / hỏng / major lạ checks.yaml → lỗi rõ ở mọi bước check, không âm thầm bỏ qua', () => {
    const missing = parseChecks({ sha: LOCAL, present: false });
    expect(workflowChecksErrors(missing, steps)).toEqual({ 'steps.1.with.checks': 'checks_missing', 'steps.2.with.checks': 'checks_missing' });
    const bad = parseChecks({ sha: LOCAL, present: true, data: { ...checksFile, extra: 1 } });
    expect(workflowChecksErrors(bad, steps.slice(0, 2))).toEqual({ 'steps.1.with.checks': 'checks_invalid' });
    const major = parseChecks({ sha: LOCAL, present: true, data: { ...checksFile, schema: 'aidev/checks@3' } });
    expect(workflowChecksErrors(major, steps.slice(0, 2))).toEqual({ 'steps.1.with.checks': 'checks_unsupported_major: Cần aidev hỗ trợ checks@3' });
  });

  it('không có bước check → không cần checks.yaml', () => {
    expect(workflowChecksErrors(parseChecks(null), [{ uses: 'agent', with: {} }])).toEqual({});
  });
});
