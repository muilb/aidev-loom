// T-16-61: `commitOf` có đường đọc nhanh (`for-each-ref`) và đường cũ (`show-ref`, `rev-parse`). Mọi trạng thái của kho phải cho cùng kết quả ở hai đường.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitOf, type GitClient, RepoObjectError } from '../src/index.ts';
import { initRepo, makeKit, tmp } from './helpers.ts';
import { dropLoose, putLoose, raw, store } from './object-store.ts';

const MAIN = 'refs/remotes/origin/main';
const LOOP = 'refs/remotes/origin/vong';

interface Repo {
  repo: string;
  objects: string;
  sha: string;
  other: string;
  tag: string;
}

/** Kho có hai commit và một tag có chú thích; `MAIN` trỏ commit đầu. */
async function repoOf(): Promise<Repo> {
  const { git } = makeKit();
  const repo = path.join(tmp('hai đường '), 'kho dự án');
  fs.mkdirSync(repo);
  await git.run(repo, ['init', '-q', '-b', 'main']);
  const sha = await initRepo(git, repo, { 'a.txt': '1\n' });
  raw(repo, ['commit', '-q', '--allow-empty', '-m', 'khác']);
  raw(repo, ['tag', '-a', 'v1', '-m', 'x', sha]);
  raw(repo, ['update-ref', MAIN, sha]);
  const oid = (rev: string): string => raw(repo, ['rev-parse', rev]).toString().trim();
  return { repo, objects: store(repo), sha, other: oid('main'), tag: oid('refs/tags/v1') };
}

const setRef = (r: Repo, ref: string, text: string): void => {
  const file = path.join(r.repo, '.git', ...ref.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${text}\n`);
};

/** Bộ nhớ trống ở mỗi client; `fast: false`: `for-each-ref` không thấy ref nào, nên `commitOf` đi đường cũ. */
function client(fast: boolean): { git: GitClient; ran: string[] } {
  const { git } = makeKit();
  const ran: string[] = [];
  const run: GitClient['run'] = (cwd, args, opts) => {
    ran.push(args[0] ?? '');
    return git.run(cwd, !fast && args[0] === 'for-each-ref' ? ['for-each-ref', 'refs/khong-co/'] : args, opts);
  };
  return { ran, git: { run, out: async (cwd, args, opts) => (await run(cwd, args, opts)).stdout.trim() } };
}

type Want = 'sha' | 'other' | 'null' | 'ném';
const CASES: [name: string, ref: string, want: Want, set: (r: Repo) => void][] = [
  ['ref thường', MAIN, 'sha', () => {}],
  ['không có ref', 'refs/remotes/origin/khong-co', 'null', () => {}],
  ['commit hỏng: nội dung của commit khác', MAIN, 'ném', (r) => putLoose(r.objects, r.sha, 'commit', raw(r.repo, ['cat-file', 'commit', r.other]))],
  ['commit hỏng: sai loại', MAIN, 'ném', (r) => putLoose(r.objects, r.sha, 'tag', raw(r.repo, ['cat-file', 'tag', r.tag]))],
  ['commit thiếu', MAIN, 'ném', (r) => dropLoose(r.objects, r.sha)],
  ['tag có chú thích', 'refs/tags/v1', 'sha', () => {}],
  ['ref trỏ tới tree', MAIN, 'ném', (r) => setRef(r, MAIN, raw(r.repo, ['rev-parse', `${r.sha}^{tree}`]).toString().trim())],
  ['ref trỏ vòng', LOOP, 'null', (r) => (setRef(r, LOOP, 'ref: refs/remotes/origin/vong2'), setRef(r, 'refs/remotes/origin/vong2', `ref: ${LOOP}`))],
  ['ref từ xa trỏ sang nhánh trên máy', MAIN, 'null', (r) => setRef(r, MAIN, 'ref: refs/heads/main')],
  ['ref từ xa trỏ sang ref cùng remote', 'refs/remotes/origin/HEAD', 'sha', (r) => setRef(r, 'refs/remotes/origin/HEAD', `ref: ${MAIN}`)],
  ['nhánh trên máy', 'refs/heads/main', 'other', () => {}],
];

describe('commitOf: đường nhanh và đường cũ cho cùng kết quả (T-16-61)', { timeout: 60_000 }, () => {
  it.each(CASES)('%s', async (_name, ref, want, set) => {
    const r = await repoOf();
    set(r);
    const ask = async (fast: boolean) => {
      const { git, ran } = client(fast);
      const got = await commitOf(git, r.repo, ref).catch((e: unknown) => (e instanceof RepoObjectError ? 'ném' : e));
      return { got, ran };
    };
    const [fast, old] = [await ask(true), await ask(false)];
    const expected = want === 'sha' ? r.sha : want === 'other' ? r.other : want === 'null' ? null : 'ném';
    expect({ nhanh: fast.got, cũ: old.got }).toEqual({ nhanh: expected, cũ: expected });
    // Đường cũ có chạy thật.
    expect(old.ran).toContain(ref.startsWith('refs/remotes/') ? 'symbolic-ref' : 'show-ref');
  });
});
