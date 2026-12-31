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
