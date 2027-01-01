// `gitConfigReader.readDoc` (T-12-16): engine-host nối adapter-git `commitOf` / `readFileAt` cho service-config.
// Phân biệt "không có file" với "có nhưng không đọc được" (quá lớn, YAML lỗi): service-config coi cái sau là lỗi. Kho git thiếu object thì ném.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultEngineGit, gitConfigReader } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const FILE = '.aidev/project.yaml';

describe('engine-host gitConfigReader.readDoc (T-12-16)', () => {
  it('ref có / không có, file có / không có, blob mất, YAML lỗi, quá 64 KB', async () => {
    const engineGit = defaultEngineGit(tempHome(), (err) => {
      throw err;
    });
    if (!engineGit) throw new Error('không có git');
    const errors: unknown[] = [];
    const reader = gitConfigReader(engineGit, (err) => errors.push(err));
    const repo = tempHome('aidev readDoc ');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'README.md'), '# r\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'không có .aidev');
    const bare = git('rev-parse', 'HEAD');

    fs.mkdirSync(path.join(repo, '.aidev'));
    fs.writeFileSync(path.join(repo, FILE), 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'có project.yaml');
    const withFile = git('rev-parse', 'HEAD');

    expect(await reader.readDoc(repo, 'main', FILE)).toEqual({
      sha: withFile,
      present: true,
      path: FILE,
      data: { schema: 'aidev/project@1', restrict: { decisions: 'deny' } },
    });
    expect(await reader.readDoc(repo, bare, FILE)).toEqual({ sha: bare, present: false });
    // Ref không có (ví dụ `origin/main` chưa fetch / đã xoá) → null; service-config quyết định có phải lỗi không.
    expect(await reader.readDoc(repo, 'origin/main', FILE)).toBeNull();

    // YAML lỗi → có file, không có dữ liệu.
    fs.writeFileSync(path.join(repo, FILE), 'restrict: [\n');
    git('commit', '-q', '-am', 'YAML lỗi');
    const broken = git('rev-parse', 'HEAD');
    expect(await reader.readDoc(repo, broken, FILE)).toEqual({ sha: broken, present: true, path: FILE, data: undefined });

    // Quá 64 KB → có file, không đọc.
    fs.writeFileSync(path.join(repo, FILE), `# ${'x'.repeat(70 * 1024)}\n`);
    git('commit', '-q', '-am', 'quá lớn');
    const large = git('rev-parse', 'HEAD');
    expect(await reader.readDoc(repo, large, FILE)).toEqual({ sha: large, present: true, path: FILE });

    // Blob của file bị xoá khỏi `.git/objects` → ném (không coi như không có ràng buộc).
    const blob = git('rev-parse', `${withFile}:${FILE}`);
    const obj = path.join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2));
    fs.chmodSync(obj, 0o644);
    fs.rmSync(obj);
    const reopened = gitConfigReader(defaultEngineGit(tempHome(), (err) => errors.push(err)) ?? engineGit, (err) => errors.push(err));
    await expect(reopened.readDoc(repo, withFile, FILE)).rejects.toMatchObject({ reason: 'git_failed', message: expect.stringContaining('git fsck') });
    expect(errors).toEqual([]);
  });
});
