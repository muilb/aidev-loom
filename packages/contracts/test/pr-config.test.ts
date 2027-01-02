// Khối `pr` của `.aidev/project.yaml` (F10 R6b–R6e, 02 §12.1; T-10-22).
import { describe, expect, it } from 'vitest';
import { PR_CONFIG_LIMITS, PrConfigViewSchema, ProjectConfigOutputSchema, ProjectYamlSchema, TrustCommandSchema } from '../src/index.ts';

const parse = (pr: unknown) => ProjectYamlSchema.safeParse({ schema: 'aidev/project@1', pr });
const paths = (pr: unknown) => parse(pr).error?.issues.map((i) => i.path.join('.')) ?? [];

describe('khối pr của project.yaml', () => {
  it('ví dụ ở 02 §12.1 hợp lệ và giữ nguyên; project không có khối pr như trước', () => {
    const create = ['glab', 'mr', 'create', '--source-branch={branch}', '--target-branch={base}', '--title={title}', '--description-file={body_file}', '--push=false', '--yes'];
    expect(parse({ host: 'gitlab', create }).data?.pr).toEqual({ host: 'gitlab', create });
    expect(parse(undefined).data).toEqual({ schema: 'aidev/project@1' });
    expect(parse({}).data?.pr).toEqual({});
  });

  it('AC-10-21 (schema): new_url bắt đầu bằng {web} hoặc https://, chỉ ba chỗ thế, chỉ với host: other', () => {
    const other = (new_url: string) => parse({ host: 'other', new_url }).success;
    expect(other('{web}/pulls/new?from={branch}&to={base}')).toBe(true);
    expect(other('https://git.example.test/new?b={branch}')).toBe(true);
    for (const bad of ['http://git.example.test/{branch}', '/pulls/new', '{web}/new?t={title}', '{web}/new?x={la}', 'https://', '{web}/a b']) expect(other(bad), bad).toBe(false);
    expect(parse({ host: 'other' }).success).toBe(true);
    for (const host of ['auto', 'github', undefined]) expect(paths({ host, new_url: '{web}/x' })).toEqual(['pr.new_url']);
  });

  it('AC-10-28: chỗ thế của create phải đứng sau phần chữ cố định; lỗi nêu đúng vị trí đối số', () => {
    for (const ok of ['--title={title}', '-t={title}', '--x={base}:{branch}', '--json={}']) expect(paths({ create: ['tool', ok] }), ok).toEqual([]);
    for (const bad of ['{title}', '-{title}', '--{title}', '{base}:{branch}', '--x={la}', '--x={title}{la}']) {
      expect(paths({ create: ['tool', '--ok', bad] }), bad).toEqual(['pr.create.2']);
    }
    expect(paths({ create: ['--x={title}'] })).toEqual(['pr.create.0']);
  });

  it('khoá lạ, host lạ, lệnh rỗng hay quá dài → sai schema', () => {
    for (const bad of [{ hots: 'gitlab' }, { host: 'gitea' }, { create: [] }, { create: 'glab mr create' }, { create: ['tool', ''] }, { create: ['tool', 'a\0b'] }]) {
      expect(parse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const long = ['tool', 'a'.repeat(4000), 'a'.repeat(4000)];
    expect(JSON.stringify(long).length).toBeGreaterThan(PR_CONFIG_LIMITS.maxCommand);
    expect(paths({ create: long })).toEqual(['pr.create']);
  });
});

describe('pr.env (T-10-52, AC-10-67)', () => {
  const messages = (env: unknown, create: unknown = ['glab']) => parse({ create, env }).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

  it('nhận tên biến thường; giữ nguyên', () => {
    expect(parse({ create: ['glab'], env: ['GITLAB_TOKEN', '_x1'] }).data?.pr?.env).toEqual(['GITLAB_TOKEN', '_x1']);
  });

  it.each([
    ['ANTHROPIC_API_KEY', 'là khoá hoặc cấu hình của AI'], ['codex_home', 'là khoá hoặc cấu hình của AI'], ['AIDEV_HOME', 'là biến riêng của app'], ['aidev_moi', 'là biến riêng của app'],
    ['path', 'app đã truyền sẵn biến này'], ['GIT_SSH_COMMAND', 'làm đổi cách git hoặc chương trình chạy'], ['LD_PRELOAD', 'làm đổi cách git hoặc chương trình chạy'], ['Node_Options', 'làm đổi cách git hoặc chương trình chạy'],
  ])('từ chối %s, lỗi nêu đúng tên và lý do', (name, why) => {
    expect(messages(['GITLAB_TOKEN', name])).toEqual([`pr.env.1: không khai được biến ${name}: ${why}`]);
  });

  it('tên sai dạng, khai hai lần, thiếu create, quá nhiều → sai schema, lỗi đúng chỗ', () => {
    for (const bad of ['A-B', 'A=1', '1A', 'A B', '%A%']) expect(messages([bad])).toEqual([`pr.env.0: tên biến không hợp lệ: ${bad}`]);
    expect(messages(['TOKEN', 'token'])).toEqual(['pr.env.1: biến token khai hai lần']);
    expect(paths({ env: ['TOKEN'] })).toEqual(['pr.env']);
    expect(parse({ create: ['glab'], env: [] }).success).toBe(false);
    expect(paths({ create: ['glab'], env: Array.from({ length: PR_CONFIG_LIMITS.maxEnv + 1 }, (_, i) => `T${i}`) })).toEqual(['pr.env']);
  });
});

describe('pr ở tập lệnh phải tin cậy và project.config', () => {
  it('TrustCommand nhận kind pr.create (INV-21)', () => {
    expect(TrustCommandSchema.safeParse({ kind: 'pr.create', name: 'pr.create', run: 'glab mr create', file: '.aidev/project.yaml' }).success).toBe(true);
  });

  it('project.config.pr tuỳ chọn (engine chưa trả vẫn hợp lệ)', () => {
    expect(ProjectConfigOutputSchema.shape.pr.safeParse(undefined).success).toBe(true);
    expect(PrConfigViewSchema.safeParse({ host: 'auto', resolvedHost: null, method: 'link' }).success).toBe(true);
    expect(PrConfigViewSchema.safeParse({ host: 'auto', resolvedHost: 'auto', method: 'gh' }).success).toBe(false);
  });
});
