// T-15-21 (01 §6.5; F15 AC-15-29): điểm tách nhánh cho `aidev-cli verify`, kể cả clone nông và replace object.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergeBasesOf } from '../src/index.ts';
import { makeKit, tmp } from './helpers.ts';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' };
const raw = (repo: string, args: string[]) => execFileSync('git', args, { cwd: repo, env: ENV, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();

/** Repo chỉ có commit (cây rỗng), dựng bằng `commit-tree`: `c(tên, ...cha)`. */
function graph() {
  const repo = path.join(tmp(), 'repo');
  fs.mkdirSync(repo);
  raw(repo, ['init', '-q', '-b', 'main']);
  const tree = raw(repo, ['write-tree']);
  const c = (name: string, ...parents: string[]) => raw(repo, ['commit-tree', tree, '-m', name, ...parents.flatMap((p) => ['-p', p])]);
  return { repo, c };
}

describe('adapters/git — mergeBasesOf (T-15-21)', () => {
  it('AC-15-29: nhánh rẽ, nhánh tụt sau, cùng commit, merge chéo (hai điểm), không có tổ tiên chung', async () => {
    const { git } = makeKit();
    const { repo, c } = graph();
    const root = c('root');
    const m = c('m', root);
    const main = c('main', c('main1', m));
    const pr = c('pr', m);
    expect(await mergeBasesOf(git, repo, main, pr)).toEqual({ bases: [m] });
    expect(await mergeBasesOf(git, repo, main, m)).toEqual({ bases: [m] });
    expect(await mergeBasesOf(git, repo, pr, pr)).toEqual({ bases: [pr] });
    const [x, y] = [c('x', m), c('y', m)];
    const bases = await mergeBasesOf(git, repo, c('xy', x, y), c('yx', y, x));
    expect('bases' in bases && [...bases.bases].sort()).toEqual([x, y].sort());
    expect(await mergeBasesOf(git, repo, main, c('khac'))).toEqual({ problem: 'unrelated' });
    for (const bad of ['HEAD', main.slice(0, 12)]) await expect(mergeBasesOf(git, repo, bad, pr)).rejects.toThrow();
  }, 60_000);

  it('AC-15-29: replace object (`git replace --graft`) không đổi được điểm tách nhánh', async () => {
    const { git } = makeKit();
    const { repo, c } = graph();
    const m = c('m', c('root'));
    const main = c('main', m);
    const pr = c('pr', m);
    raw(repo, ['replace', '--graft', pr, main]);
    expect(raw(repo, ['merge-base', main, pr])).toBe(main);
    expect(await mergeBasesOf(git, repo, main, pr)).toEqual({ bases: [m] });
    // Kể cả khi client bật lại replace (đè `core.useReplaceRefs=false` của safetyConfig).
    const replacing: typeof git = { ...git, run: (cwd, args, o) => git.run(cwd, ['-c', 'core.useReplaceRefs=true', ...args], o) };
    expect(await mergeBasesOf(replacing, repo, main, pr)).toEqual({ bases: [m] });
  }, 60_000);

  it('AC-15-29: clone nông: thiếu điểm tách nhánh, hay phần bị cắt giấu điểm tách nhánh mới hơn → shallow; phần bị cắt cũ hơn → nhận', async () => {
    const { git } = makeKit();
    const { repo, c } = graph();
    const shallow = (...shas: string[]) => fs.writeFileSync(path.join(repo, '.git', 'shallow'), shas.map((s) => `${s}\n`).join(''));
    // a = merge(y, x); x nằm sau d, y nằm sau cc; b nằm sau d. Điểm tách nhánh thật là d.
    const cc = c('cc', c('root'));
    const d = c('d', cc);
    const x = c('x', d);
    const a = c('a', c('y', cc), x);
    const b = c('b', d);
    expect(await mergeBasesOf(git, repo, a, b)).toEqual({ bases: [d] });
    // Cắt cha của x: git thấy cc, cũ hơn d.
    shallow(x);
    expect(raw(repo, ['merge-base', a, b])).toBe(cc);
    expect(await mergeBasesOf(git, repo, a, b)).toEqual({ problem: 'shallow' });
    // Cắt dưới điểm tách nhánh: vẫn đúng.
    shallow(cc);
    expect(await mergeBasesOf(git, repo, a, b)).toEqual({ bases: [d] });
    // Cắt cả hai nhánh: không còn điểm chung.
    shallow(x, b);
    expect(await mergeBasesOf(git, repo, x, b)).toEqual({ problem: 'shallow' });
    // Chạy từ thư mục con vẫn đọc đúng file shallow.
    fs.mkdirSync(path.join(repo, 'thư mục'));
    expect(await mergeBasesOf(git, path.join(repo, 'thư mục'), x, b)).toEqual({ problem: 'shallow' });
  }, 60_000);
});
